// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TypeBridgeMac",
    platforms: [
        .macOS(.v13),
    ],
    products: [
        .executable(name: "TypeBridge", targets: ["TypeBridgeMac"]),
    ],
    targets: [
        .executableTarget(
            name: "TypeBridgeMac",
            path: "Sources/TypeBridgeMac",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("WebKit"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("ApplicationServices"),
                .linkedFramework("Carbon"),
                .linkedFramework("CoreImage"),
                .linkedFramework("Security"),
            ]
        ),
    ]
)
