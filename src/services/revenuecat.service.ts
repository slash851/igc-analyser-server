import { createHmac, timingSafeEqual } from "crypto";
import { Prisma, SubscriptionPlan } from "@prisma/client";
import { prisma } from "../config/prisma";
import { HttpError } from "../utils/http-error";

const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

export interface RevenueCatEvent {
    id: string;
    type: string;
    app_user_id?: string;
    original_app_user_id?: string;
    aliases?: string[];
    entitlement_id?: string | null;
    entitlement_ids?: string[] | null;
    transferred_from?: string[];
    transferred_to?: string[];
}

interface RevenueCatWebhook {
    api_version?: string;
    event: RevenueCatEvent;
}

function equalSecrets(actual: string, expected: string): boolean {
    const actualBuffer = Buffer.from(actual);
    const expectedBuffer = Buffer.from(expected);
    return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function verifyRevenueCatSignature(rawBody: Buffer, header: string | undefined, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
    if (!header) return false;
    const timestamp = header.match(/(?:^|,)\s*t=(\d+)(?:,|$)/)?.[1];
    const signature = header.match(/(?:^|,)\s*v1=([a-f0-9]+)(?:,|$)/i)?.[1];
    if (!timestamp || !signature || Math.abs(nowSeconds - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;
    const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody.toString("utf8")}`).digest("hex");
    return equalSecrets(signature, expected);
}

function appUserIds(event: RevenueCatEvent): string[] {
    return [...new Set([
        event.app_user_id,
        event.original_app_user_id,
        ...(event.aliases ?? []),
    ].filter((value): value is string => Boolean(value)))];
}

function entitlementIds(event: RevenueCatEvent): string[] {
    return [...new Set([event.entitlement_id, ...(event.entitlement_ids ?? [])].filter((value): value is string => Boolean(value)))];
}

export function isPremiumEntitlementEvent(event: RevenueCatEvent, premiumEntitlementId: string): boolean {
    return entitlementIds(event).includes(premiumEntitlementId);
}

export class RevenueCatService {
    async process(rawBody: Buffer, authorization: string | undefined, signature: string | undefined) {
        this.verifyRequest(rawBody, authorization, signature);
        let body: RevenueCatWebhook;
        try {
            body = JSON.parse(rawBody.toString("utf8")) as RevenueCatWebhook;
        } catch {
            throw new HttpError(400, "Invalid RevenueCat webhook JSON.");
        }
        if (!body.event?.id || !body.event.type) throw new HttpError(400, "RevenueCat webhook event is missing an ID or type.");

        const event = body.event;
        const premiumEntitlementId = process.env.REVENUECAT_PREMIUM_ENTITLEMENT_ID || "premium";
        const candidates = appUserIds(event);
        const user = candidates.length === 0 ? null : await prisma.user.findFirst({
            where: {
                OR: [
                    { id: { in: candidates } },
                    { revenueCatAppUserId: { in: candidates } },
                ],
            },
        });

        try {
            await prisma.$transaction(async (tx) => {
                await tx.revenueCatWebhookEvent.create({
                    data: {
                        id: event.id,
                        type: event.type,
                        appUserId: event.app_user_id,
                        payload: body as unknown as Prisma.InputJsonValue,
                        userId: user?.id,
                    },
                });

                if (!user) return;
                const isPremium = isPremiumEntitlementEvent(event, premiumEntitlementId);
                const type = event.type.toUpperCase();
                if (type === "EXPIRATION" && isPremium) {
                    await tx.user.update({ where: { id: user.id }, data: { subscriptionPlan: SubscriptionPlan.FREE } });
                } else if (isPremium && ["INITIAL_PURCHASE", "RENEWAL", "UNCANCELLATION", "NON_RENEWING_PURCHASE", "PRODUCT_CHANGE", "TEMPORARY_ENTITLEMENT_GRANT", "PURCHASE_REDEEMED"].includes(type)) {
                    await tx.user.update({
                        where: { id: user.id },
                        data: { subscriptionPlan: SubscriptionPlan.PREMIUM, revenueCatAppUserId: event.app_user_id ?? user.revenueCatAppUserId },
                    });
                }

                if (type === "TRANSFER" && isPremium) {
                    const transferredFrom = event.transferred_from ?? [];
                    if (transferredFrom.length) {
                        await tx.user.updateMany({
                            where: { OR: [{ id: { in: transferredFrom } }, { revenueCatAppUserId: { in: transferredFrom } }] },
                            data: { subscriptionPlan: SubscriptionPlan.FREE },
                        });
                    }
                    const transferredTo = event.transferred_to ?? candidates;
                    await tx.user.updateMany({
                        where: { OR: [{ id: { in: transferredTo } }, { revenueCatAppUserId: { in: transferredTo } }] },
                        data: { subscriptionPlan: SubscriptionPlan.PREMIUM },
                    });
                }
            });
        } catch (error) {
            if ((error as { code?: string }).code === "P2002") return { duplicate: true };
            throw error;
        }
        return { duplicate: false };
    }

    private verifyRequest(rawBody: Buffer, authorization: string | undefined, signature: string | undefined) {
        const configuredAuthorization = process.env.REVENUECAT_WEBHOOK_AUTHORIZATION;
        const signingSecret = process.env.REVENUECAT_WEBHOOK_SIGNING_SECRET;
        if (!configuredAuthorization && !signingSecret) {
            throw new HttpError(503, "RevenueCat webhook authentication is not configured.");
        }
        if (configuredAuthorization && (!authorization || !equalSecrets(authorization, configuredAuthorization))) {
            throw new HttpError(401, "Invalid RevenueCat webhook authorization.");
        }
        if (signingSecret && !verifyRevenueCatSignature(rawBody, signature, signingSecret)) {
            throw new HttpError(401, "Invalid RevenueCat webhook signature.");
        }
    }
}
