import { expect, mock, test } from "bun:test";

const alert = mock();
const permission = mock(() => ({ granted: true }));
const library = mock(() => ({ canceled: true }));
const camera = mock(() => ({
  canceled: false,
  assets: [
    {
      uri: "file:///photo.jpg",
      fileSize: 1200,
      type: "image",
      width: 200,
      height: 160,
    },
  ],
}));
mock.module("react-native", () => ({ Alert: { alert } }));
mock.module("expo-document-picker", () => ({}));
mock.module("expo-file-system", () => ({
  Directory: mock(),
  File: mock(),
  Paths: {},
}));
mock.module("expo-image-picker", () => ({
  requestCameraPermissionsAsync: permission,
  launchCameraAsync: camera,
  launchImageLibraryAsync: library,
}));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn: mock() }));
mock.module("@/lib/network/api-env", () => ({ getApiBaseUrl: () => "" }));
const { pickPhotosAndVideos } = await import("./pick-media");

test("camera checks permission and capacity, preserves metadata, and records video for Gusts", async () => {
  expect(await pickPhotosAndVideos({ camera: true, remaining: 0 })).toEqual([]);
  expect(permission).not.toHaveBeenCalled();
  permission.mockReturnValueOnce({ granted: false });
  expect(await pickPhotosAndVideos({ camera: true, remaining: 2 })).toEqual([]);
  expect(camera).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledTimes(1);
  const result = await pickPhotosAndVideos({ camera: true, remaining: 2 });
  expect(result[0]).toMatchObject({
    uri: "file:///photo.jpg",
    mimeType: "image/jpeg",
    width: 200,
    height: 160,
    size: 1200,
  });
  expect(camera).toHaveBeenCalledWith({ mediaTypes: ["images"], quality: 1 });
  camera.mockReturnValueOnce({ canceled: true, assets: [] });
  expect(
    await pickPhotosAndVideos({ camera: true, videoOnly: true, remaining: 1 })
  ).toEqual([]);
  expect(camera).toHaveBeenLastCalledWith({
    mediaTypes: ["videos"],
    quality: 1,
  });
  expect(library).not.toHaveBeenCalled();
});

test("image and video choices filter the library, respect remaining slots and cancel cleanly", async () => {
  expect(await pickPhotosAndVideos({ imagesOnly: true, remaining: 4 })).toEqual(
    []
  );
  expect(library).toHaveBeenLastCalledWith(
    expect.objectContaining({
      allowsMultipleSelection: true,
      selectionLimit: 4,
      mediaTypes: ["images"],
    })
  );
  expect(await pickPhotosAndVideos({ videoOnly: true, remaining: 1 })).toEqual(
    []
  );
  expect(library).toHaveBeenLastCalledWith(
    expect.objectContaining({
      allowsMultipleSelection: false,
      selectionLimit: 1,
      mediaTypes: ["videos"],
    })
  );
  await pickPhotosAndVideos({ remaining: 2 });
  expect(library).toHaveBeenLastCalledWith(
    expect.objectContaining({ mediaTypes: ["images", "videos"] })
  );
});
