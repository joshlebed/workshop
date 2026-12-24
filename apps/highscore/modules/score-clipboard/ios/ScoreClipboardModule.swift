import ExpoModulesCore
import UIKit

public final class ScoreClipboardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ScoreClipboard")

    // Metadata only. Called after opt-in to skip the setup copy, and before
    // posting to invalidate an offer if the pasteboard has changed.
    AsyncFunction("revision") { () -> Int in
      UIPasteboard.general.changeCount
    }.runOnQueue(.main)

    AsyncFunction("readChanged") { (previous: Int?) -> [String: Any] in
      guard UIApplication.shared.applicationState == .active else { return [:] }
      let board = UIPasteboard.general
      let revision = board.changeCount
      guard previous != revision, board.numberOfItems == 1, board.hasStrings else {
        return ["revision": revision]
      }
      // A failed read can mean Deny, a cancelled prompt or unavailable data.
      guard let text = board.string else { return ["revision": revision, "unavailable": true] }
      guard revision == board.changeCount, text.utf8.count <= 4096 else {
        return ["revision": revision]
      }
      return ["revision": revision, "text": text]
    }.runOnQueue(.main)
  }
}
