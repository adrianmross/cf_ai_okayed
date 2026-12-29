import SwiftUI

@main
struct OkayedApp: App {
  @State private var model = ScanModel()

  var body: some Scene {
    WindowGroup { ScanScreen(model: model).preferredColorScheme(.dark) }
  }
}
