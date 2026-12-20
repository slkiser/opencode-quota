import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";

import { isRecord } from "./json-guards.js";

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
# Only the directory-only diagnostic can return exception text. It never touches a key.
trap {
  if ($kind -eq 'directory') {
    @{ failure = "line $($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)" } | ConvertTo-Json -Compress
    exit 0
  }
  exit 1
}
$directory = if ($kind -eq 'directory') { $path } else { [IO.Path]::GetDirectoryName($path) }
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$trusted = @($user.Value, '${SYSTEM}', '${ADMINISTRATORS}')
$root = [IO.Path]::GetPathRoot($path)
if ($root -notmatch '^[A-Za-z]:\\$') { throw 'Not a local path' }
$drive = [IO.DriveInfo]::new($root)
if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $drive.DriveFormat -ne 'NTFS') { throw 'Not local NTFS' }

function Get-Descriptor($acl) {
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
  if ($null -eq $descriptor.DiscretionaryAcl) { throw 'Null DACL' }
  return $descriptor
}

# Check from the drive root down before trusting or creating each child.
$ancestors = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
for ($parent = [IO.Directory]::GetParent($directory); $parent; $parent = $parent.Parent) {
  $ancestors.Push($parent)
}
$ancestorMask = 0
foreach ($parent in $ancestors) {
  if (!$parent.Exists -and $kind -ne 'file') { $null = $parent.Create() }
  if ([int][IO.File]::GetAttributes($parent.FullName) -band [int][IO.FileAttributes]::ReparsePoint) { throw 'Redirected path' }
  $descriptor = Get-Descriptor ([IO.Directory]::GetAccessControl($parent.FullName))
  # An owner can rewrite the DACL. Windows also uses TrustedInstaller as a system
  # directory owner. Its access rules are still checked like any other SID's.
  if ($descriptor.Owner.Value -notin $trusted -and
      $descriptor.Owner.Value -ne 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464') {
    throw 'Untrusted ancestor owner'
  }
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace -isnot [Security.AccessControl.QualifiedAce]) { throw 'Unexpected ancestor rule' }
    # Windows PowerShell 5.1 cannot bit-mask byte-backed AceFlags directly.
    # Inherit-only grants apply further down the path, where we check the actual child DACL.
    if ([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) { continue }
    if ($ace.AceQualifier -eq [Security.AccessControl.AceQualifier]::AccessDenied) { continue }
    if ($ace.AceQualifier -ne [Security.AccessControl.AceQualifier]::AccessAllowed) { throw 'Unexpected ancestor rule' }
    if ($ace.SecurityIdentifier.Value -notin $trusted) {
      $ancestorMask = [int]$ancestorMask -bor [int]$ace.AccessMask
      if ($ancestorMask -band ${REPLACEMENT_RIGHTS}) { throw 'Replaceable ancestor' }
    }
  }
}

function Get-PrivateAcl($target, $acl) {
  $descriptor = Get-Descriptor $acl
  if (!$acl.AreAccessRulesProtected -or $descriptor.Owner.Value -notin @($user.Value, '${ADMINISTRATORS}')) {
    throw 'Unsafe key owner or inheritance'
  }
  $allow = foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace -isnot [Security.AccessControl.QualifiedAce]) { throw 'Unexpected access rule' }
    if ($ace.IsInherited -or $ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed -or
        $ace.SecurityIdentifier.Value -notin $trusted) {
      throw 'Unexpected access rule'
    }
    $ace.SecurityIdentifier.Value
  }
  $reparse = [bool]([int][IO.File]::GetAttributes($target) -band [int][IO.FileAttributes]::ReparsePoint)
  if ($reparse -or $user.Value -notin @($allow)) { throw 'Unsafe key storage' }
  return @{
    user = $user.Value
    owner = $descriptor.Owner.Value
    protected = $acl.AreAccessRulesProtected
    reparse = $reparse
    allow = [string[]]@($allow)
    ancestorMask = $ancestorMask
  }
}

if ($kind -ne 'file') {
  $security = [Security.AccessControl.DirectorySecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $user, [Security.AccessControl.FileSystemRights]::FullControl,
    [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit',
    [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow))
  $null = [IO.Directory]::CreateDirectory($directory, $security)
}
if ([int][IO.File]::GetAttributes($directory) -band [int][IO.FileAttributes]::ReparsePoint) { throw 'Redirected key directory' }
$result = @{ directory = Get-PrivateAcl $directory ([IO.Directory]::GetAccessControl($directory)) }

if ($kind -eq 'temporary') {
  # CreateNew with an explicit protected DACL. Verify the handle before generating
  # the key, then flush it to disk before Node publishes the hard link.
  $security = [Security.AccessControl.FileSecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $user, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow))
  $stream = [IO.FileStream]::new($path, [IO.FileMode]::CreateNew,
    [Security.AccessControl.FileSystemRights]'Read, Write, Synchronize', [IO.FileShare]::None,
    4096, [IO.FileOptions]::None, $security)
  try {
    $result.file = Get-PrivateAcl $path ($stream.GetAccessControl())
    $bytes = [byte[]]::new(32)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $key = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    $data = [Text.Encoding]::ASCII.GetBytes('v1:' + $key + [char]10)
    $stream.Write($data, 0, $data.Length)
    $stream.Flush($true)
  } finally {
    $stream.Dispose()
  }
} elseif ($kind -eq 'file') {
  if ([int][IO.File]::GetAttributes($path) -band [int][IO.FileAttributes]::ReparsePoint) { throw 'Redirected key file' }
  $stream = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try {
    $result.file = Get-PrivateAcl $path ($stream.GetAccessControl())
    if ($stream.Length -gt 128) { throw 'Invalid key length' }
    $reader = [IO.StreamReader]::new($stream)
    try { $result.file.key = $reader.ReadToEnd() } finally { $reader.Dispose() }
  } finally {
    $stream.Dispose()
  }
}
$result | ConvertTo-Json -Depth 4 -Compress
`;

const ENCODED_WINDOWS_ACL = Buffer.from(WINDOWS_ACL, "utf16le").toString("base64");

type Target = "directory" | "temporary" | "file";

// A copy of process.env loses Windows' case-insensitive property lookup.
function windowsEnv(name: "systemroot" | "windir"): string | undefined {
  for (const key of Object.keys(process.env)) {
    if (key.toLowerCase() !== name) continue;
    const value = process.env[key]?.trim();
    if (value) return value;
  }
}

function runWindowsAcl(path: string, kind: Target): Promise<string> {
  const root = windowsEnv("systemroot") ?? windowsEnv("windir");
  if (!root) throw new Error("Missing Windows system root");
  return new Promise((resolve, reject) => {
    const child = execFile(
      join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-InputFormat",
        "None",
        "-EncodedCommand",
        ENCODED_WINDOWS_ACL,
      ],
      {
        env: { ...process.env, QUOTA_ACL_PATH: path, QUOTA_ACL_KIND: kind },
        encoding: "utf8",
        windowsHide: true,
        timeout: 15_000,
      },
      (error, stdout) => {
        // execFile errors can include stderr. Never propagate the command or its output.
        if (error)
          reject(
            new Error(error.killed ? "Windows ACL check timed out" : "Windows ACL command failed"),
          );
        else resolve(stdout);
      },
    );
    child.stdin?.end();
  });
}

function verifyAcl(
  path: string,
  directory: boolean,
  result: unknown,
): asserts result is Record<string, unknown> {
  const info = lstatSync(path);
  if (
    info.isSymbolicLink() ||
    !(directory ? info.isDirectory() : info.isFile()) ||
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
}

/** Verify the directory in the same process that creates or reads the key. */
export async function checkWindowsIdentityAcl(
  path: string,
  kind: Target,
): Promise<string | undefined> {
  const stdout = await runWindowsAcl(path, kind);
  let result: unknown;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new Error("Invalid Windows ACL response");
  }
  if (!isRecord(result)) throw new Error("Missing Windows ACL response");
  if (kind === "directory" && typeof result.failure === "string") {
    throw new Error(`Windows directory check failed: ${result.failure}`);
  }
  verifyAcl(kind === "directory" ? path : dirname(path), true, result.directory);
  if (kind === "directory") return;
  verifyAcl(path, false, result.file);
  if (kind === "file") {
    if (typeof result.file.key !== "string") throw new Error("Missing Windows identity key");
    return result.file.key;
  }
}
