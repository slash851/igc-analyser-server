import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { isPremiumEntitlementEvent, verifyRevenueCatSignature } from "../src/services/revenuecat.service";

test("verifies a RevenueCat HMAC over the unchanged request body", () => {
    const secret = "webhook-signing-secret";
    const timestamp = 1_725_000_000;
    const body = Buffer.from('{"event":{"id":"event-1"}}');
    const signature = createHmac("sha256", secret).update(`${timestamp}.${body.toString("utf8")}`).digest("hex");

    assert.equal(verifyRevenueCatSignature(body, `t=${timestamp},v1=${signature}`, secret, timestamp), true);
    assert.equal(verifyRevenueCatSignature(Buffer.from('{"event": {"id":"event-1"}}'), `t=${timestamp},v1=${signature}`, secret, timestamp), false);
    assert.equal(verifyRevenueCatSignature(body, `t=${timestamp - 301},v1=${signature}`, secret, timestamp), false);
});

test("matches only the configured Premium entitlement", () => {
    assert.equal(isPremiumEntitlementEvent({ id: "1", type: "INITIAL_PURCHASE", entitlement_ids: ["premium"] }, "premium"), true);
    assert.equal(isPremiumEntitlementEvent({ id: "2", type: "INITIAL_PURCHASE", entitlement_ids: ["another-product"] }, "premium"), false);
});
