// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "board-ears",
    platforms: [.macOS(.v14)],
    dependencies: [
        // Pinned: FluidAudio's API changes between releases.
        .package(url: "https://github.com/FluidInference/FluidAudio", exact: "0.18.5"),
    ],
    targets: [
        .executableTarget(
            name: "board-ears",
            dependencies: [.product(name: "FluidAudio", package: "FluidAudio")],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ]
)
