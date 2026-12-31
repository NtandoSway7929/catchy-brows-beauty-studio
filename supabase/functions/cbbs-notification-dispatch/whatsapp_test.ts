import { createWhatsAppTransport } from "./whatsapp.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("WhatsApp transport stays inert without explicit enablement and credentials", async () => {
  const transport = createWhatsAppTransport(() => "");
  assertEquals(transport.readyChannels, []);
  const result = await transport.send({
    notificationId: "11111111-1111-4111-8111-111111111111",
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    eventType: "appointment.confirmed",
    channel: "whatsapp",
    recipientName: "Nomsa",
    recipientEmail: null,
    recipientPhone: "0821234567",
    content: { channel: "whatsapp", template: "appointment.confirmed", subject: "", text: "Confirmed" },
  });
  assertEquals(result.accepted, false);
  assertEquals(result.errorCode, "provider_configuration_missing");
});

Deno.test("WhatsApp transport normalizes ZA number and sends via Meta Cloud API when enabled", async () => {
  let capturedUrl = "";
  let capturedPayload: Record<string, unknown> | null = null;
  const envMap: Record<string, string> = {
    CBBS_WHATSAPP_DISPATCH_ENABLED: "true",
    CBBS_WHATSAPP_ACCESS_TOKEN: "EAA_test_token_value_that_is_not_real",
    CBBS_WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
  };
  const transport = createWhatsAppTransport(
    (name) => envMap[name] ?? "",
    (input, init) => {
      capturedUrl = String(input);
      capturedPayload = JSON.parse(String(init?.body ?? "{}"));
      return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: "wamid.test123" }] }), { status: 200 }));
    },
  );

  assertEquals(transport.readyChannels, ["whatsapp"]);
  const result = await transport.send({
    notificationId: "11111111-1111-4111-8111-111111111111",
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
    eventType: "appointment.confirmed",
    channel: "whatsapp",
    recipientName: "Nomsa",
    recipientEmail: null,
    recipientPhone: "082 123 4567",
    content: { channel: "whatsapp", template: "appointment.confirmed", subject: "", text: "Your CBBS appointment is confirmed." },
  });

  assertEquals(result.accepted, true);
  assertEquals(result.providerReference, "wamid.test123");
  assertEquals(capturedUrl, "https://graph.facebook.com/v21.0/123456789012345/messages");
  assertEquals((capturedPayload as Record<string, unknown> | null)?.to, "27821234567");
});
