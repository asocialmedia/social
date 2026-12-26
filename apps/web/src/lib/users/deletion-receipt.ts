const receiptKey = "asm:deletion-receipt";
export const validReceipt = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);

export function passReceipt(receipt: string) {
  if (!validReceipt(receipt)) {
    return;
  }
  try {
    sessionStorage.setItem(receiptKey, receipt);
  } catch {
    // The confirmation step also offers a manual copy in storage-restricted browsers.
  }
}

export function takeReceipt() {
  try {
    const code = sessionStorage.getItem(receiptKey);
    sessionStorage.removeItem(receiptKey);
    return validReceipt(code) ? code : null;
  } catch {
    return null;
  }
}
