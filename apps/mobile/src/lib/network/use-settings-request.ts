import { useInstall } from "@/features/auth/state/install";
import {
  networkRequest,
  NetworkRequestError,
} from "@/features/network/lib/network-api";

export function useSettingsRequest() {
  const { runWithInstallToken } = useInstall();
  return async (path: string, method: string, body?: unknown) => {
    const result = await runWithInstallToken(
      async () => {
        try {
          return {
            data: await networkRequest(path, {
              method,
              body: JSON.stringify(body),
            }),
          };
        } catch (error) {
          if (
            error instanceof NetworkRequestError &&
            error.status === 403 &&
            error.message === "install-token-required"
          ) {
            return { retry: true };
          }
          throw error;
        }
      },
      (value) => "retry" in value
    );
    if (!result || !("data" in result)) {
      throw new Error("Verify this device and try again.");
    }
    return result.data;
  };
}
