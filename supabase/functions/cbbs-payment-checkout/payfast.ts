// Pure TypeScript RFC 1321 MD5 + PayFast hosted checkout & ITN signature helpers.
// Zero external dependencies; conforms to PayFast's official parameter signing spec.

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0,
);

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j += 1) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i += 1) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const rot = MD5_S[i];
      B = (B + (((F << rot) | (F >>> (32 - rot))) >>> 0)) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return Array.from(out).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function payfastEncode(value: string): string {
  return encodeURIComponent(value.trim())
    .replace(/%20/g, "+")
    .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

export function buildPayFastSignature(
  params: ReadonlyArray<readonly [string, string]>,
  passphrase = "",
): string {
  const parts: string[] = [];
  for (const [key, value] of params) {
    if (key === "signature") continue;
    if (value.trim() === "") continue;
    parts.push(`${key}=${payfastEncode(value)}`);
  }
  if (passphrase.trim() !== "") {
    parts.push(`passphrase=${payfastEncode(passphrase)}`);
  }
  return md5Hex(parts.join("&"));
}

export type PayFastCheckoutInput = {
  attemptReference: string;
  obligationId: string;
  amountZar: number;
  itemName: string;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  customerEmail?: string | null;
};

export type PayFastCheckoutSession = {
  provider: "payfast";
  mode: "sandbox" | "live";
  checkoutUrl: string;
  providerSessionReference: string;
  formFields: Record<string, string>;
};

export function createPayFastCheckoutSession(
  env: (name: string) => string,
  input: PayFastCheckoutInput,
): PayFastCheckoutSession {
  const mode = env("CBBS_PAYFAST_MODE").trim().toLowerCase() === "live" ? "live" : "sandbox";
  const merchantId = env("CBBS_PAYFAST_MERCHANT_ID").trim();
  const merchantKey = env("CBBS_PAYFAST_MERCHANT_KEY").trim();
  const passphrase = env("CBBS_PAYFAST_PASSPHRASE").trim();

  if (!merchantId || !merchantKey) {
    throw new Error("payfast_credentials_not_configured");
  }

  const orderedFields: Array<[string, string]> = [
    ["merchant_id", merchantId],
    ["merchant_key", merchantKey],
    ["return_url", input.returnUrl],
    ["cancel_url", input.cancelUrl],
    ["notify_url", input.notifyUrl],
  ];

  if (input.customerEmail && input.customerEmail.trim()) {
    orderedFields.push(["email_address", input.customerEmail.trim()]);
  }

  orderedFields.push(
    ["m_payment_id", input.attemptReference],
    ["amount", input.amountZar.toFixed(2)],
    ["item_name", input.itemName.slice(0, 100)],
    ["custom_str1", input.obligationId],
  );

  const signature = buildPayFastSignature(orderedFields, passphrase);
  orderedFields.push(["signature", signature]);

  const formFields: Record<string, string> = {};
  for (const [key, value] of orderedFields) {
    formFields[key] = value;
  }

  const checkoutUrl = mode === "live"
    ? "https://www.payfast.co.za/eng/process"
    : "https://sandbox.payfast.co.za/eng/process";

  return {
    provider: "payfast",
    mode,
    checkoutUrl,
    providerSessionReference: input.attemptReference,
    formFields,
  };
}
