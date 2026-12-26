// Only replay a signed request after an explicit short rejection before delivery.
// The caller reuses the same body and abort deadline across both attempts.
export async function withDeliveryBackoff<
  T extends { status: number; headers: Pick<Headers, "get"> },
>(send: () => Promise<T>) {
  const response = await send();
  if (response.status !== 429) {
    return response;
  }
  const seconds = response.headers.get("retry-after");
  if (!seconds || !/^[1-5]$/u.test(seconds)) {
    return response;
  }
  // oxlint-disable-next-line promise/avoid-new -- Adapt the browser and Android timer handles to await the delay.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, Number(seconds) * 1000);
  });
  return send();
}
