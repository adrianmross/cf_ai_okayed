// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "Weave",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [.library(name: "Weave", targets: ["Weave"])],
  targets: [
    // Reading a picture is arithmetic from end to end, and far too slow unoptimized to point a camera at anything.
    .target(name: "Weave", swiftSettings: [.unsafeFlags(["-O"], .when(configuration: .debug))]),
    // A camera for tests and the bench: draws a seal as a phone would see it. Not in the library.
    .target(name: "Drawn", dependencies: ["Weave"], swiftSettings: [.unsafeFlags(["-O"], .when(configuration: .debug))]),
    .executableTarget(name: "weave-bench", dependencies: ["Weave", "Drawn"]),
    .testTarget(name: "WeaveTests", dependencies: ["Weave", "Drawn"], resources: [.copy("Fixtures")]),
  ]
)
