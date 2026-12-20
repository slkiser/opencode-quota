import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "./json-guards.js";

const SYSTEM = "S-1-5-18";
const ADMINISTRATORS = "S-1-5-32-544";

// Windows PowerShell 5.1 (.NET Framework). Paths are data, never PowerShell source.
// Create the directory with its final DACL so other first-use processes never see an
// unprotected directory. Never repair an existing key or directory: it may have been exposed.
const WINDOWS_ACL = String.raw`
$ErrorActionPreference = 'Stop'
$path = $env:QUOTA_ACL_PATH
$kind = $env:QUOTA_ACL_KIND
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$root = [IO.Path]::GetPathRoot($path)
if ($root -notmatch '^[A-Za-z]:\\$') { throw 'Not a local path' }
$drive = [IO.DriveInfo]::new($root)
if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') { throw 'Not local NTFS' }
if ($kind -eq 'directory') {
  $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
}
for ($parent = [IO.Directory]::GetParent($path); $parent; $parent = $parent.Parent) {
  if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected path' }
}

if ($kind -eq 'directory') {
  $security = [Security.AccessControl.DirectorySecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
  $null = [IO.Directory]::CreateDirectory($path, $security)
}

$attributes = [IO.File]::GetAttributes($path)
if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point' }
if ($kind -eq 'temporary') {
  # The caller holds a newly created, empty file inside the verified directory.
  $security = [Security.AccessControl.FileSecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
  [IO.File]::SetAccessControl($path, $security)
}

if ($kind -eq 'directory') {
  $acl = [IO.Directory]::GetAccessControl($path)
} else {
  $acl = [IO.File]::GetAccessControl($path)
}
# Inspect every raw ACE, including types filtered out by GetAccessRules.
$descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
$allow = foreach ($ace in $descriptor.DiscretionaryAcl) {
  if ($ace.IsInherited -or $ace.AceType -ne 'AccessAllowed') { throw 'Unexpected access rule' }
  $ace.SecurityIdentifier.Value
}
@{
  user = $user.Value
  owner = $descriptor.Owner.Value
  protected = $acl.AreAccessRulesProtected
  reparse = [bool]([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)
  allow = @($allow)
} | ConvertTo-Json -Compress
`;

/** Throw on any failure. Only an absent key file permits a first publication. */
export function checkWindowsIdentityAcl(
  path: string,
  kind: "directory" | "temporary" | "file",
): void {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("Missing Windows system root");
  const result: unknown = JSON.parse(
    execFileSync(
      join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_ACL],
      {
        env: { ...process.env, QUOTA_ACL_PATH: path, QUOTA_ACL_KIND: kind },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        timeout: 5000,
      },
    ),
  );
  const info = lstatSync(path);
  if (
    info.isSymbolicLink() ||
    !(kind === "directory" ? info.isDirectory() : info.isFile()) ||
    !isRecord(result) ||
    result.reparse !== false ||
    result.protected !== true ||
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
