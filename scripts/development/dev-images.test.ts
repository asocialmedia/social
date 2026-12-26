import { expect, test } from "bun:test";

const registryImage = /^[^/]*[.:][^/]*\/.+/;

test("dev services use explicit registries for pulled images", async () => {
  const composeFile = Bun.file(
    new URL("../../docker/docker-compose.dev.yml", import.meta.url)
  );
  const compose = Bun.YAML.parse(await composeFile.text()) as {
    services: Record<string, { build?: unknown; image: string }>;
  };
  const pulledImages = Object.values(compose.services)
    .filter((service) => !service.build)
    .map((service) => service.image);

  expect(pulledImages.length).toBeGreaterThan(0);
  for (const image of pulledImages) {
    expect(image).toMatch(registryImage);
  }
});

test("the dev classifier build uses an explicit registry for its base image", async () => {
  const dockerfile = Bun.file(
    new URL("../../services/classifier/Dockerfile", import.meta.url)
  );
  const baseImage = (await dockerfile.text()).match(/^FROM\s+(\S+)/m)?.[1];

  expect(baseImage).toMatch(registryImage);
});
