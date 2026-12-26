export function storageCredentials(
  environment: Record<string, string | undefined>
) {
  const accessKeyId = environment.ASMOB_ACCESS_KEY_ID;
  const secretAccessKey = environment.ASMOB_SECRET_ACCESS_KEY;
  if (accessKeyId !== undefined || secretAccessKey !== undefined) {
    if (!accessKeyId?.trim() || !secretAccessKey?.trim()) {
      throw new Error("Both scoped object storage credentials are required");
    }
    return { accessKeyId, secretAccessKey };
  }
  if (environment.ASMOB_REQUIRE_SCOPED_CREDENTIALS === "true") {
    throw new Error("Scoped object storage credentials are required");
  }
  return {
    accessKeyId: environment.ASMOB_ROOT_USER ?? "asmob-admin",
    secretAccessKey: environment.ASMOB_ROOT_PASSWORD ?? "asmob-admin",
  };
}
