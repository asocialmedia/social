import { afterAll, beforeEach, expect, mock, test } from "bun:test";

const insert = mock((row: { id: string; originalKey: string }) =>
  Promise.resolve({ id: row.id })
);
const scheduleCleanup = mock((_mediaId: string) => Promise.resolve());
const readBytes = mock(() => Promise.resolve<string | null>("0"));
const readJobs = mock(() => Promise.resolve({ count: 0 }));

mock.module("@asm/db", () => ({
  and: mock(),
  cancelMediaCleanup: mock(),
  consumeRateLimit: () => Promise.resolve({ allowed: true }),
  prisma: {
    orm: {
      public: {
        PostMedia: {
          select: () => ({ create: insert }),
          where: () => ({ aggregate: readJobs }),
        },
      },
    },
  },
  redis: { get: readBytes },
  scheduleMediaCleanup: scheduleCleanup,
  toPrismaDateTime: mock(),
}));
mock.module("../../../env", () => ({
  env: {
    ASMOB_BUCKET_NAME: "fixture",
    ASMOB_PUBLIC_ENDPOINT: "https://upload.example.test",
    ASMOB_ROOT_USER: "fixture",
    ASMOB_ROOT_PASSWORD: "fixture",
  },
}));

const { createInitiatedUpload, MEDIA_LIMITS } =
  await import("./media-pipeline");
const initiate = () =>
  createInitiatedUpload({
    declaredMime: "image/gif",
    fileName: "example.gif",
    fileSize: 185_000,
    purpose: "comment",
    userId: "fixture",
  });

beforeEach(() => {
  insert.mockClear();
  scheduleCleanup.mockClear();
});
afterAll(() => mock.restore());

test("a small GIF starts both quota reads together and inserts the exact signed key once", async () => {
  const jobs = Promise.withResolvers<{ count: number }>();
  readJobs.mockReturnValueOnce(jobs.promise);
  readBytes.mockImplementationOnce(() => {
    jobs.resolve({ count: 0 });
    return Promise.resolve("0");
  });
  const { mediaId, uploadUrl } = await initiate();
  expect(insert).toHaveBeenCalledTimes(1);
  const row = insert.mock.calls[0]?.[0];
  expect(row).toMatchObject({ id: mediaId, status: "UPLOADING" });
  expect(row?.originalKey.startsWith(`quarantine/${mediaId}/`)).toBe(true);
  expect(new URL(String(uploadUrl)).pathname).toBe(
    `/fixture/${row?.originalKey}`
  );
  expect(scheduleCleanup).toHaveBeenCalledWith(mediaId);
});

test("processing and storage limits still stop writes before signing", async () => {
  readJobs.mockResolvedValueOnce({
    count: MEDIA_LIMITS.maxConcurrentProcessingPerUser,
  });
  await expect(initiate()).rejects.toMatchObject({ status: 429 });
  readBytes.mockResolvedValueOnce(String(MEDIA_LIMITS.maxUserStorageBytes));
  await expect(initiate()).rejects.toMatchObject({ status: 507 });
  expect(insert).not.toHaveBeenCalled();
  expect(scheduleCleanup).not.toHaveBeenCalled();
});

test("a byte counter outage does not bypass the database processing limit", async () => {
  readJobs.mockRejectedValueOnce(new Error("unavailable"));
  readBytes.mockRejectedValueOnce(new Error("redis unavailable"));
  await expect(initiate()).rejects.toThrow("unavailable");
  expect(insert).not.toHaveBeenCalled();
  readBytes.mockRejectedValueOnce(new Error("redis unavailable"));
  const { uploadUrl } = await initiate();
  expect(uploadUrl).toBeString();
});
