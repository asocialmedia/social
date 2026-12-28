// Clients supply bytes after signing. The SDK otherwise signs the CRC32 of
// an empty body and requests checksummed multipart assembly without part CRCs.
export const uploadChecksumPolicy = {
  requestChecksumCalculation: "WHEN_REQUIRED",
} as const;
