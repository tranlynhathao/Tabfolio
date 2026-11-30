import Foundation

final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        // Tabfolio uses WebExtensions APIs. No native messages carry workspace data.
        context.completeRequest(returningItems: [])
    }
}
