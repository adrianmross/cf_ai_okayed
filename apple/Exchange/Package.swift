// swift-tools-version: 6.0
import PackageDescription

// Two phones, one seal, and a proof that goes from either to the other over Bluetooth (docs/exchange.md).
//
// OkayedExchange has no screens: the session, its keys and the two ends of the radio. OkayedExchangeUI draws it.

#if os(Linux)
// CryptoKit under another name, so the tests also run where there's no Mac.
let crypto: [Package.Dependency] = [.package(url: "https://github.com/apple/swift-crypto.git", "3.0.0" ..< "5.0.0")]
let cryptoTarget: [Target.Dependency] = [.product(name: "Crypto", package: "swift-crypto")]
#else
let crypto: [Package.Dependency] = []
let cryptoTarget: [Target.Dependency] = []
#endif

let package = Package(
    name: "Exchange",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [
        .library(name: "OkayedExchange", targets: ["OkayedExchange"]),
        .library(name: "OkayedExchangeUI", targets: ["OkayedExchangeUI"]),
    ],
    dependencies: crypto + [.package(path: "../Weave")],
    targets: [
        .target(name: "OkayedExchange", dependencies: cryptoTarget),
        .target(name: "OkayedExchangeUI", dependencies: ["OkayedExchange", "Weave"]),
        .testTarget(name: "OkayedExchangeTests", dependencies: ["OkayedExchange", "OkayedExchangeUI"], resources: [.copy("vectors.json")]),
    ],
    swiftLanguageModes: [.v6]
)
