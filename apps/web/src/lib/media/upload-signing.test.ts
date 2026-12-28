import { expect, test } from "bun:test";

import {
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { multipartPartCount, multipartPartBounds } from "./multipart-upload";
import { uploadChecksumPolicy } from "./upload-signing";

test("presigning an unknown body never asserts the checksum of empty bytes", async () => {
  const client = new S3Client({
    ...uploadChecksumPolicy,
    credentials: { accessKeyId: "fixture", secretAccessKey: "fixture" },
    endpoint: "http://localhost:9000",
    forcePathStyle: true,
    region: "us-east-1",
  });
  const object = { Bucket: "fixture", Key: "test.mp4" };
  const urls = await Promise.all([
    getSignedUrl(client, new PutObjectCommand(object)),
    getSignedUrl(
      client,
      new UploadPartCommand({ ...object, PartNumber: 64, UploadId: "fixture" })
    ),
  ]);
  for (const url of urls) {
    const params = new URL(url).searchParams;
    expect(params.has("x-amz-checksum-crc32")).toBe(false);
    expect(params.has("x-amz-sdk-checksum-algorithm")).toBe(false);
    expect(params.has("X-Amz-Signature")).toBe(true);
  }
});

test("the final part covers the exact 1 GiB boundary", () => {
  const size = 1024 ** 3;
  expect(multipartPartCount(size)).toBe(64);
  expect(multipartPartBounds(size, 64)).toEqual({
    start: size - 16 * 1024 ** 2,
    end: size,
  });
  expect(multipartPartBounds(size, 65)).toBeNull();
});
