import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { isRecord } from "./json-guards.js";

const execute = promisify(execFile);
const SYSTEM = "S-1-5-18";
const ADMINISTRATORS = "S-1-5-32-544";
// FILE_DELETE_CHILD, DELETE, WRITE_DAC, WRITE_OWNER, GENERIC_ALL. CreateFiles
// and CreateDirectories alone (common on the drive root) cannot replace an existing child.
const REPLACEMENT_RIGHTS = 0x40 | 0x10000 | 0x40000 | 0x80000 | 0x10000000;

// Windows PowerShell 5.1 (.NET Framework). Paths are data, never PowerShell source.
// Never repair an existing key or directory: it may have been exposed.
const WINDOWS_ACL = String.raw`
$ErrorActionPreference = 'Stop'
$path = $env:QUOTA_ACL_PATH
$kind = $env:QUOTA_ACL_KIND
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$trusted = @($user.Value, '${SYSTEM}', '${ADMINISTRATORS}')
$root = [IO.Path]::GetPathRoot($path)
if ($root -notmatch '^[A-Za-z]:\\$') { throw 'Not a local path' }
$drive = [IO.DriveInfo]::new($root)
if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') { throw 'Not local NTFS' }

function Get-Descriptor($acl) {
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($null -eq $descriptor.DiscretionaryAcl) { throw 'Null DACL' }
  return $descriptor
}

# Check from the drive root down before trusting or creating each child.
$ancestors = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
for ($parent = [IO.Directory]::GetParent($path); $parent; $parent = $parent.Parent) {
  $ancestors.Push($parent)
}
$ancestorMask = 0
foreach ($parent in $ancestors) {
  if (!$parent.Exists -and $kind -eq 'directory') { $null = $parent.Create() }
  if ([IO.File]::GetAttributes($parent.FullName) -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected path' }
  $descriptor = Get-Descriptor ([IO.Directory]::GetAccessControl($parent.FullName))
  # An owner can rewrite the DACL. Windows also uses TrustedInstaller as a system
  # directory owner. Its access rules are still checked like any other SID's.
  if ($descriptor.Owner.Value -notin $trusted -and
      $descriptor.Owner.Value -ne 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464') {
    throw 'Untrusted ancestor owner'
  }
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    # Inherit-only grants apply further down the path, where we check the actual child DACL.
    if ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) { continue }
    if ($ace.AceQualifier -eq 'AccessDenied') { continue }
    if ($ace.AceQualifier -ne 'AccessAllowed') { throw 'Unexpected ancestor rule' }
    if ($ace.SecurityIdentifier.Value -notin $trusted) {
      $ancestorMask = $ancestorMask -bor $ace.AccessMask
      if ($ancestorMask -band ${REPLACEMENT_RIGHTS}) { throw 'Replaceable ancestor' }
    }
  }
}

if ($kind -eq 'directory') {
  $security = [Security.AccessControl.DirectorySecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
  $null = [IO.Directory]::CreateDirectory($path, $security)
}

if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point' }
if ($kind -eq 'temporary') {
  # The caller holds a newly created, empty file inside the verified directory.
  $security = [Security.AccessControl.FileSecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
  [IO.File]::SetAccessControl($path, $security)
}

$stream = $null
try {
  if ($kind -eq 'file') {
    # Deny writers and deletion while checking and reading this exact file.
    $stream = [IO.File]::Open($path, 'Open', 'Read', 'Read')
    $acl = $stream.GetAccessControl()
  } elseif ($kind -eq 'directory') {
    $acl = [IO.Directory]::GetAccessControl($path)
  } else {
    $acl = [IO.File]::GetAccessControl($path)
  }
  $descriptor = Get-Descriptor $acl
  if (!$acl.AreAccessRulesProtected -or $descriptor.Owner.Value -notin @($user.Value, '${ADMINISTRATORS}')) {
    throw 'Unsafe key owner or inheritance'
  }
  $allow = foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace.IsInherited -or $ace.AceType -ne 'AccessAllowed' -or $ace.SecurityIdentifier.Value -notin $trusted) {
      throw 'Unexpected access rule'
    }
    $ace.SecurityIdentifier.Value
  }
  $reparse = [bool]([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)
  if ($reparse -or $user.Value -notin @($allow)) { throw 'Unsafe key storage' }
  $result = @{
    user = $user.Value
    owner = $descriptor.Owner.Value
    protected = $acl.AreAccessRulesProtected
    reparse = $reparse
    allow = @($allow)
    ancestorMask = $ancestorMask
  }
  if ($stream) {
    if ($stream.Length -gt 128) { throw 'Invalid key length' }
    $reader = [IO.StreamReader]::new($stream)
    try { $result.key = $reader.ReadToEnd() } finally { $reader.Dispose() }
  }
  $result | ConvertTo-Json -Compress
} finally {
  if ($stream) { $stream.Dispose() }
}
`;

/** Only a verified file returns key material. Never log subprocess output or errors. */
export async function checkWindowsIdentityAcl(
  path: string,
  kind: "directory" | "temporary" | "file",
): Promise<string | undefined> {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("Missing Windows system root");
  const { stdout } = await execute(
    join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_ACL],
    {
      env: { ...process.env, QUOTA_ACL_PATH: path, QUOTA_ACL_KIND: kind },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000,
    },
  );
  const result: unknown = JSON.parse(stdout);
  const info = lstatSync(path);
  if (
    info.isSymbolicLink() ||
    !(kind === "directory" ? info.isDirectory() : info.isFile()) ||
    !isRecord(result) ||
    result.reparse !== false ||
    result.protected !== true ||
    typeof result.ancestorMask !== "number" ||
    !Number.isSafeInteger(result.ancestorMask) ||
    (result.ancestorMask & REPLACEMENT_RIGHTS) !== 0 ||
    typeof result.user !== "string" ||
    !/^S-1-\d+(-\d+)+$/u.test(result.user) ||
    (result.owner !== result.user && result.owner !== ADMINISTRATORS) ||
    !Array.isArray(result.allow) ||
    !result.allow.includes(result.user) ||
    !result.allow.every((sid) => sid === result.user || sid === SYSTEM || sid === ADMINISTRATORS)
  ) {
    throw new Error("Unprotected Windows identity key storage");
  }
  if (kind === "file") {
    if (typeof result.key !== "string") throw new Error("Missing Windows identity key");
    return result.key;
  }
}
