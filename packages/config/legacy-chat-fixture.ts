// Synthetic identity backup, key wrap and message captured with 9eb6df449.
// Keep these bytes fixed so both clients must still read the old format.
export const legacyChat = {
  backup: {
    ciphertext:
      "2mqLwVnXS9V+xuBoNneDDt1oIj36gjlEOpU32yx2a0V9X5yN+5mVuvQeE7NKbTMR5DgkQwUKaGd+tV60fiiCuMkL4WfvtX0PeMoO+HiYcSfpV9HxOX09a5K7gYQi8GQVVu9FMuR8j5nbvnyRP2OYUfx4dQEBz+f36VZsseXH5/2Rqtz6QY2HkZH/9/WNI+ccIFxkUxuafJ+O1RNLUDHYSM3sHxA4TboUmsCkWuFrom0XjCPm2HCTa1dBGL3f7VKwRGqO6WH/L+OrApNRjT5Hb3CVnsPFqeIaGmoW5v+iOE1fMXbY",
    iv: "Hr6UY/fusn4XRI/B",
  },
  wrapped: {
    ciphertext:
      "B18ysOm7GLbwdzgnv5x1mxSNHTNDlfuy5hHwtAYcNfTpi/pri8IR8weJuSlNklef",
    iv: "1fuWeeFxWEDW2ksH",
  },
  publicJwk: {
    crv: "P-256",
    ext: true,
    key_ops: [],
    kty: "EC",
    x: "gS0l2-XMOPbmaALozhyBdVOPChQHdDcrCqmbg3t3UvM",
    y: "mR5VsvjICpgiY-mZVuEblNHCOD6RO809FJFZvbSCW98",
  },
  row: {
    ciphertext:
      "PRygm1g8eJ0K384NR6qr1xxueVpkowDGWABxcY/YnCenrkYIyegW2gOPy4WqCNEqTK+epXyNhW28VMXb2R6A",
    iv: "1uMaTrqN1U3IyeCB",
    ratchetIndex: 77,
  },
};
