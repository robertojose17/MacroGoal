// Reviewed native candidate, deliberately NOT linked/autoloaded until an iOS build
// verifies StoreKit + RevenueCat receipt ownership/finish ordering.
// No secret keys, no generic promo lookup, no regular-price fallback.
import Foundation
import StoreKit

@available(iOS 15.0, *)
@MainActor
final class AppleRewardsBridgeCandidate {
    static let shared = AppleRewardsBridgeCandidate()
    private var inFlight = false

    struct Claim {
        let productID: String
        let offerID: String
        let keyID: String
        let nonce: UUID
        let signature: Data
        let timestamp: Int
        let appAccountToken: UUID
        let expectedOriginalID: UInt64
        let expiresAt: Date
    }
    enum Outcome {
        case pending
        case cancelled
        case submitted(jws: String, transactionID: UInt64)
    }
    enum ClaimError: Error { case busy, expired, invalidProduct, invalidOffer, wrongAccount, unverified, unknown }

    // Caller obtains this one-use claim from the authenticated server after an
    // explicit customer tap. Must synchronize RevenueCat to this owner before call.
    func redeem(_ claim: Claim) async throws -> Outcome {
        guard !inFlight else { throw ClaimError.busy }
        inFlight = true
        defer { inFlight = false }
        guard Date() < claim.expiresAt else { throw ClaimError.expired }
        guard claim.productID == "Monthly_MG",
              !claim.offerID.isEmpty, !claim.keyID.isEmpty, !claim.signature.isEmpty else { throw ClaimError.invalidProduct }
        let products = try await Product.products(for: [claim.productID])
        guard products.count == 1, let product = products.first, product.id == claim.productID,
              let subscription = product.subscription,
              subscription.subscriptionPeriod.unit == .month,
              subscription.subscriptionPeriod.value == 1 else { throw ClaimError.invalidProduct }
        guard let offer = subscription.promotionalOffers.first(where: { $0.id == claim.offerID }),
              offer.price == 0, offer.paymentMode == .freeTrial,
              offer.period.unit == .month, offer.period.value == 1, offer.periodCount == 1 else { throw ClaimError.invalidOffer }

        // StoreKit must prove the active underlying subscription belongs to the
        // same account and lineage. Missing account token fails closed.
        var ownerMatches = false
        for await result in Transaction.currentEntitlements {
            if case .verified(let transaction) = result,
               transaction.productID == claim.productID,
               transaction.originalID == claim.expectedOriginalID,
               transaction.appAccountToken == claim.appAccountToken,
               transaction.revocationDate == nil {
                ownerMatches = true
                break
            }
        }
        guard ownerMatches else { throw ClaimError.wrongAccount }
        guard Date() < claim.expiresAt else { throw ClaimError.expired }
        // Apple's official StoreKit confirmation sheet; no automatic regular-price
        // purchase path if the signed promotion is rejected or is no longer valid.
        let options: Set<Product.PurchaseOption> = [
            .appAccountToken(claim.appAccountToken),
            .promotionalOffer(offerID: claim.offerID, keyID: claim.keyID, nonce: claim.nonce,
                              signature: claim.signature, timestamp: claim.timestamp)
        ]
        switch try await product.purchase(options: options) {
        case .pending: return .pending
        case .userCancelled: return .cancelled
        case .success(let result):
            guard case .verified(let transaction) = result else { throw ClaimError.unverified }
            guard transaction.productID == claim.productID,
                  transaction.originalID == claim.expectedOriginalID,
                  transaction.appAccountToken == claim.appAccountToken,
                  transaction.revocationDate == nil else { throw ClaimError.wrongAccount }
            // Only server JWS verification of the actual zero-price offer and
            // resulting period confirms a reward. A purchase-sheet success may
            // schedule a future promo rather than prove that period has elapsed.
            // Do not finish here until receipt synchronization/RC ownership and
            // transaction finishing have been coordinated in the actual native build.
            return .submitted(jws: result.jwsRepresentation, transactionID: transaction.id)
        @unknown default: throw ClaimError.unknown
        }
    }
}
