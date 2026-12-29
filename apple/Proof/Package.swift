// swift-tools-version: 6.0
import PackageDescription

// Checks what a seal carries, with packages/grant's own code in JavaScriptCore, so there's one checker to review and
// not two. Only the handoff's lock is done here, with CryptoKit, since JavaScriptCore has no Web Crypto.

let package = Package(
  name: "Proof",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [.library(name: "Proof", targets: ["Proof"])],
  targets: [
    .target(name: "Proof", resources: [.copy("Resources/check.js")]),
    .testTarget(name: "ProofTests", dependencies: ["Proof"], resources: [.copy("online.json")]),
  ],
  swiftLanguageModes: [.v6]
)
