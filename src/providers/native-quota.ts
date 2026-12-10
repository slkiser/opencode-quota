import { NativeQuotaError } from "../lib/native-quota-process.js";
import { type AccountResult, failedAccount, type ProviderRow } from "./contract.js";

export async function nativeQuotaAccount(
  name: string,
  read: () => Promise<ProviderRow[]>,
): Promise<AccountResult> {
  try {
    return { name, rows: await read(), errors: [] };
  } catch (error) {
    if (error instanceof NativeQuotaError) {
      const facts = error.code === "local_tool" ? undefined : { code: error.code };
      return failedAccount(name, error.message, facts);
    }
    return failedAccount(name, "Failed to read quota data from the local runtime");
  }
}
