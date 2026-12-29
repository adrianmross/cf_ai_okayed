// swift-tools-version: 6.0
import PackageDescription

// Reading, checking and setting up NFC cards that stand for a permission (docs/tap.md).

let package = Package(
    name: "Tap",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "OkayedTap", targets: ["OkayedTap"])],
    targets: [
        .target(name: "OkayedTap"),
        .testTarget(name: "OkayedTapTests", dependencies: ["OkayedTap"]),
    ],
    swiftLanguageModes: [.v6]
)
