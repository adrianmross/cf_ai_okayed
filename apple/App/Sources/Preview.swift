import AVFoundation
import SwiftUI

/// The camera's picture, with the seal it has found lit up where it lies: a ring that fills as a moving seal comes in,
/// and the lines as they were read. Drawn in layers, not in SwiftUI, because it changes with every look.
struct Preview: UIViewRepresentable {
  let camera: Camera
  let overlay: Overlay

  func makeUIView(context _: Context) -> Overlay {
    overlay.show(camera.session)
    return overlay
  }

  func updateUIView(_: Overlay, context _: Context) {}

  final class Overlay: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    private var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    private let lines = CAShapeLayer()
    private let ring = CAShapeLayer()
    private let filled = CAShapeLayer()

    func show(_ session: AVCaptureSession) {
      preview.session = session
      preview.videoGravity = .resizeAspectFill
      backgroundColor = .black
      for (shape, width, alpha) in [(lines, 1.6, 0.9), (ring, 3.0, 0.35), (filled, 4.0, 1.0)] {
        shape.fillColor = nil
        shape.strokeColor = UIColor.white.withAlphaComponent(alpha).cgColor
        shape.lineWidth = width
        shape.lineCap = .round
        shape.lineJoin = .round
        shape.opacity = 0
        layer.addSublayer(shape)
      }
    }

    override func layoutSubviews() {
      super.layoutSubviews()
      [lines, ring, filled].forEach { $0.frame = bounds }
    }

    func draw(_ look: Look) {
      CATransaction.begin()
      // The ring glides from look to look and the lines jump, since between two weaves there's nothing true to show.
      CATransaction.setAnimationDuration(0.08)
      let edge = path([look.edge])
      let on: Float = look.edge.isEmpty ? 0 : 1
      if !look.edge.isEmpty {
        ring.path = edge
        filled.path = edge
      }
      ring.opacity = on
      filled.opacity = on
      filled.strokeEnd = look.progress
      CATransaction.setDisableActions(true)
      lines.path = path(look.lines)
      lines.opacity = look.lines.isEmpty ? 0 : 1
      CATransaction.commit()
    }

    private func path(_ runs: [[CGPoint]]) -> CGPath {
      let out = CGMutablePath()
      for run in runs where !run.isEmpty { out.addLines(between: run.map { preview.layerPointConverted(fromCaptureDevicePoint: $0) }) }
      return out
    }
  }
}
