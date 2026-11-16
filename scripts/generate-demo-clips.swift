// Generates the illustrative demo clip pair used by the landing page and Studio.
//
//   swiftc -O scripts/generate-demo-clips.swift -o /tmp/forge-gen
//   /tmp/forge-gen public/demo            # the two shipped clips
//   /tmp/forge-gen public/demo <dir>      # ...plus validation fixtures in <dir>
//
// Both clips are rendered from the SAME procedural scene (no third-party footage):
//   sample-reference.mp4  1280x720, high bitrate   -> the clean master render
//   sample-original.mp4    640x360, noisy, starved -> a synthetically degraded copy
//
// Neither file is the output of an AI model. The UI labels the pair accordingly.

import AVFoundation
import CoreGraphics
import CoreText
import Foundation

struct Variant {
  let file: String
  let width: Int
  let height: Int
  let bitrate: Int
  let noise: Int        // +/- amplitude of per-pixel luma grain, 0 = none
  let duration: Double
  let fps: Int32
}

// Deterministic pseudo-random helper so both variants draw identical geometry.
struct LCG {
  var state: UInt64
  mutating func next() -> Double {
    state = state &* 6364136223846793005 &+ 1442695040888963407
    return Double((state >> 33) & 0xFFFFFF) / Double(0xFFFFFF)
  }
}

let V_W: CGFloat = 1280
let V_H: CGFloat = 720
let HORIZON: CGFloat = 236
let LOOP: Double = 10 // seconds; every motion is periodic over this span

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
  CGColor(
    srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
    green: CGFloat((hex >> 8) & 0xFF) / 255,
    blue: CGFloat(hex & 0xFF) / 255,
    alpha: a)
}

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

func linearGradient(_ ctx: CGContext, _ stops: [(CGFloat, CGColor)], from: CGPoint, to: CGPoint) {
  let g = CGGradient(
    colorsSpace: srgb, colors: stops.map { $0.1 } as CFArray, locations: stops.map { $0.0 })!
  ctx.drawLinearGradient(
    g, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
}

func radialGlow(_ ctx: CGContext, at c: CGPoint, radius: CGFloat, color: UInt32, alpha: CGFloat) {
  let g = CGGradient(
    colorsSpace: srgb, colors: [rgb(color, alpha), rgb(color, 0)] as CFArray, locations: [0, 1])!
  ctx.drawRadialGradient(g, startCenter: c, startRadius: 0, endCenter: c, endRadius: radius, options: [])
}

struct Ridge {
  let base: CGFloat
  let amps: [CGFloat]
  let freqs: [CGFloat]
  let phases: [CGFloat]
  let color: UInt32
  let sway: CGFloat
  let trees: Bool

  func y(_ x: CGFloat) -> CGFloat {
    var v = base
    for i in 0..<amps.count { v += amps[i] * sin(x * freqs[i] + phases[i]) }
    return v
  }
}

let ridges: [Ridge] = [
  Ridge(base: 420, amps: [70, 34, 12], freqs: [0.0041, 0.0113, 0.031], phases: [0.4, 1.9, 0.2],
        color: 0xA9C4E8, sway: 6, trees: false),
  Ridge(base: 360, amps: [52, 26, 9], freqs: [0.0057, 0.0149, 0.043], phases: [2.2, 0.3, 1.1],
        color: 0x7FA3D6, sway: 14, trees: false),
  Ridge(base: 306, amps: [34, 18, 6], freqs: [0.0072, 0.0201, 0.057], phases: [4.0, 2.6, 0.7],
        color: 0x4F79B8, sway: 26, trees: true),
  Ridge(base: 262, amps: [20, 10, 4], freqs: [0.0093, 0.0262, 0.071], phases: [1.2, 5.1, 2.4],
        color: 0x2B4F8C, sway: 44, trees: true),
]

func drawRidges(_ ctx: CGContext, phase: Double) {
  for (index, r) in ridges.enumerated() {
    let dx = r.sway * CGFloat(sin(phase))
    let path = CGMutablePath()
    path.move(to: CGPoint(x: -120, y: HORIZON))
    var x: CGFloat = -120
    while x <= V_W + 120 {
      path.addLine(to: CGPoint(x: x, y: r.y(x - dx)))
      x += 3
    }
    path.addLine(to: CGPoint(x: V_W + 120, y: HORIZON))
    path.closeSubpath()
    ctx.addPath(path)
    ctx.setFillColor(rgb(r.color))
    ctx.fillPath()

    if r.trees {
      // Conifers along the ridge line: thin, high-frequency detail.
      var rng = LCG(state: UInt64(1000 + index * 77))
      ctx.setFillColor(rgb(index == 3 ? 0x1E3B6E : 0x3F66A3))
      var tx: CGFloat = -160
      while tx < V_W + 160 {
        tx += CGFloat(5 + rng.next() * 9)
        let h = CGFloat(9 + rng.next() * (index == 3 ? 20 : 12))
        let w = h * 0.34
        let sx = tx + dx
        let baseY = r.y(tx) - 2
        ctx.move(to: CGPoint(x: sx - w, y: baseY))
        ctx.addLine(to: CGPoint(x: sx, y: baseY + h))
        ctx.addLine(to: CGPoint(x: sx + w, y: baseY))
        ctx.closePath()
        ctx.fillPath()
      }
    }
  }
}

func drawText(_ ctx: CGContext, _ text: String, at p: CGPoint, size: CGFloat, color: CGColor) {
  let font = CTFontCreateWithName("HelveticaNeue-Medium" as CFString, size, nil)
  let attrs: [NSAttributedString.Key: Any] = [
    NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): color,
    NSAttributedString.Key(kCTKernAttributeName as String): 0.6,
  ]
  let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
  ctx.textPosition = p
  CTLineDraw(line, ctx)
}

func drawScene(_ ctx: CGContext, t: Double, frame: Int) {
  let phase = 2 * Double.pi * t / LOOP

  // Sky
  linearGradient(
    ctx,
    [(0, rgb(0xFFE9CF)), (0.22, rgb(0xCFE4FF)), (0.6, rgb(0x6FA8F5)), (1, rgb(0x1F5FD1))],
    from: CGPoint(x: 0, y: HORIZON), to: CGPoint(x: 0, y: V_H))

  // Sun and glow
  let sun = CGPoint(x: 884, y: 452 + 4 * CGFloat(sin(phase)))
  radialGlow(ctx, at: sun, radius: 330, color: 0xFFF3D6, alpha: 0.75)
  radialGlow(ctx, at: sun, radius: 120, color: 0xFFFFFF, alpha: 0.9)
  ctx.setFillColor(rgb(0xFFFDF4))
  ctx.fillEllipse(in: CGRect(x: sun.x - 44, y: sun.y - 44, width: 88, height: 88))

  // Clouds: soft puffs with a slow periodic drift
  var crng = LCG(state: 4242)
  for c in 0..<7 {
    let cx = CGFloat(crng.next()) * V_W
    let cy = 470 + CGFloat(crng.next()) * 200
    let drift = CGFloat(18 + crng.next() * 26) * CGFloat(sin(phase + Double(c) * 0.9))
    let puffs = 5 + Int(crng.next() * 4)
    for _ in 0..<puffs {
      let ox = CGFloat(crng.next() - 0.5) * 220
      let oy = CGFloat(crng.next() - 0.5) * 26
      let r = CGFloat(36 + crng.next() * 54)
      ctx.saveGState()
      ctx.translateBy(x: cx + ox + drift, y: cy + oy)
      ctx.scaleBy(x: 1.9, y: 0.62)
      radialGlow(ctx, at: .zero, radius: r, color: 0xFFFFFF, alpha: 0.5)
      ctx.restoreGState()
    }
  }

  // Birds on a looping path
  ctx.setStrokeColor(rgb(0x16305E, 0.85))
  ctx.setLineWidth(1.6)
  ctx.setLineCap(.round)
  for b in 0..<7 {
    let o = Double(b) * 0.55
    let bx = 520 + 330 * CGFloat(cos(phase + o * 0.35)) + CGFloat(b) * 16
    let by = 560 + 46 * CGFloat(sin(2 * phase + o)) - CGFloat(b % 3) * 14
    let flap = 5 + 4 * CGFloat(sin(8 * phase + o * 3))
    let s: CGFloat = 9
    ctx.move(to: CGPoint(x: bx - s, y: by + flap))
    ctx.addQuadCurve(to: CGPoint(x: bx, y: by), control: CGPoint(x: bx - s * 0.5, y: by + flap * 1.1))
    ctx.addQuadCurve(to: CGPoint(x: bx + s, y: by + flap), control: CGPoint(x: bx + s * 0.5, y: by + flap * 1.1))
    ctx.strokePath()
  }

  // Mountains
  drawRidges(ctx, phase: phase)

  // Lake: base tone, mirrored mountains, sun column, ripples
  ctx.saveGState()
  ctx.clip(to: CGRect(x: 0, y: 0, width: V_W, height: HORIZON))
  linearGradient(
    ctx, [(0, rgb(0x123A7A)), (0.7, rgb(0x5E97E6)), (1, rgb(0xD8E6FA))],
    from: CGPoint(x: 0, y: 0), to: CGPoint(x: 0, y: HORIZON))
  ctx.saveGState()
  ctx.translateBy(x: 0, y: 2 * HORIZON)
  ctx.scaleBy(x: 1, y: -1)
  ctx.setAlpha(0.42)
  drawRidges(ctx, phase: phase)
  ctx.restoreGState()

  var srng = LCG(state: 99)
  for i in 0..<34 {
    let f = CGFloat(i) / 34
    let y = HORIZON - 6 - f * (HORIZON - 14)
    let w = 26 + f * 190 + CGFloat(srng.next()) * 40
    let flicker = 0.35 + 0.3 * sin(3 * phase + Double(i) * 1.7)
    let jitter = CGFloat(sin(2 * phase + Double(i) * 0.8)) * (4 + f * 14)
    ctx.setFillColor(rgb(0xFFF6DF, CGFloat(flicker)))
    ctx.fill(CGRect(x: sun.x - w / 2 + jitter, y: y, width: w, height: 1.6 + f * 2.2))
  }

  var rrng = LCG(state: 7)
  for i in 0..<260 {
    let rx = CGFloat(rrng.next()) * V_W
    let depth = CGFloat(rrng.next())
    let ry = HORIZON - 4 - depth * depth * (HORIZON - 8)
    let len = 14 + depth * 90 * CGFloat(rrng.next())
    let k = Double(1 + i % 3)
    let a = 0.10 + 0.16 * (0.5 + 0.5 * sin(k * phase + Double(i)))
    let drift = CGFloat(sin(phase + Double(i) * 0.37)) * (6 + depth * 20)
    ctx.setFillColor(rgb(i % 4 == 0 ? 0x0D2C63 : 0xFFFFFF, CGFloat(a)))
    ctx.fill(CGRect(x: rx + drift, y: ry, width: len, height: 1 + depth * 1.4))
  }
  ctx.restoreGState()

  // Sailboat: thin mast and rigging lines
  let boatX = 372 + 46 * CGFloat(sin(phase))
  let boatY = 150 + 2.5 * CGFloat(sin(2 * phase))
  let tilt = 0.035 * CGFloat(sin(2 * phase + 0.6))
  ctx.saveGState()
  ctx.translateBy(x: boatX, y: boatY)
  ctx.rotate(by: tilt)
  ctx.setFillColor(rgb(0x0F2247))
  ctx.move(to: CGPoint(x: -58, y: 12))
  ctx.addLine(to: CGPoint(x: 62, y: 12))
  ctx.addLine(to: CGPoint(x: 44, y: -6))
  ctx.addLine(to: CGPoint(x: -44, y: -6))
  ctx.closePath()
  ctx.fillPath()
  ctx.setFillColor(rgb(0xB8FF3B))
  ctx.fill(CGRect(x: -50, y: 7, width: 104, height: 2))
  ctx.setStrokeColor(rgb(0x0F2247))
  ctx.setLineWidth(2.2)
  ctx.move(to: CGPoint(x: 0, y: 12))
  ctx.addLine(to: CGPoint(x: 0, y: 150))
  ctx.strokePath()
  ctx.setFillColor(rgb(0xFFFFFF, 0.96))
  ctx.move(to: CGPoint(x: 5, y: 22))
  ctx.addLine(to: CGPoint(x: 5, y: 144))
  ctx.addLine(to: CGPoint(x: 66, y: 22))
  ctx.closePath()
  ctx.fillPath()
  ctx.setFillColor(rgb(0xE6EEFB, 0.96))
  ctx.move(to: CGPoint(x: -5, y: 26))
  ctx.addLine(to: CGPoint(x: -5, y: 122))
  ctx.addLine(to: CGPoint(x: -46, y: 26))
  ctx.closePath()
  ctx.fillPath()
  ctx.setStrokeColor(rgb(0x7F93B8, 0.9))
  ctx.setLineWidth(0.8)
  for s in 1..<8 {
    let yy = 22 + CGFloat(s) * 15
    let reach = 61 * (1 - (yy - 22) / 122)
    ctx.move(to: CGPoint(x: 5, y: yy))
    ctx.addLine(to: CGPoint(x: 5 + reach, y: yy))
  }
  ctx.strokePath()
  ctx.setStrokeColor(rgb(0x0F2247, 0.8))
  ctx.setLineWidth(0.7)
  ctx.move(to: CGPoint(x: 0, y: 150))
  ctx.addLine(to: CGPoint(x: 62, y: 12))
  ctx.move(to: CGPoint(x: 0, y: 150))
  ctx.addLine(to: CGPoint(x: -58, y: 12))
  ctx.strokePath()
  ctx.restoreGState()

  // Burnt-in caption: fine text is where resolution loss shows first.
  let label = String(format: "FORGE  \u{00B7}  illustrative sample clip  \u{00B7}  frame %03d", frame)
  drawText(ctx, label, at: CGPoint(x: 31, y: 27), size: 15, color: rgb(0x0B1B3F, 0.55))
  drawText(ctx, label, at: CGPoint(x: 30, y: 28), size: 15, color: rgb(0xFFFFFF, 0.92))
}

func encode(_ v: Variant, to dir: URL) throws {
  let url = dir.appendingPathComponent(v.file)
  try? FileManager.default.removeItem(at: url)

  let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
  writer.shouldOptimizeForNetworkUse = true
  let input = AVAssetWriterInput(
    mediaType: .video,
    outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: v.width,
      AVVideoHeightKey: v.height,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: v.bitrate,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        AVVideoMaxKeyFrameIntervalKey: Int(v.fps) * 2,
        AVVideoExpectedSourceFrameRateKey: Int(v.fps),
      ],
    ])
  input.expectsMediaDataInRealTime = false
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: input,
    sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: v.width,
      kCVPixelBufferHeightKey as String: v.height,
    ])
  writer.add(input)
  guard writer.startWriting() else { throw writer.error ?? NSError(domain: "forge", code: 1) }
  writer.startSession(atSourceTime: .zero)

  let frames = Int(v.duration * Double(v.fps))
  var grain = LCG(state: 2026)
  for frame in 0..<frames {
    while !input.isReadyForMoreMediaData { usleep(2000) }
    var pb: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
    guard let buffer = pb else { throw NSError(domain: "forge", code: 2) }
    CVPixelBufferLockBaseAddress(buffer, [])
    let base = CVPixelBufferGetBaseAddress(buffer)!
    let rowBytes = CVPixelBufferGetBytesPerRow(buffer)
    let ctx = CGContext(
      data: base, width: v.width, height: v.height, bitsPerComponent: 8, bytesPerRow: rowBytes,
      space: srgb,
      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    ctx.interpolationQuality = .high
    ctx.scaleBy(x: CGFloat(v.width) / V_W, y: CGFloat(v.height) / V_H)
    drawScene(ctx, t: Double(frame) / Double(v.fps), frame: frame)

    if v.noise > 0 {
      let p = base.assumingMemoryBound(to: UInt8.self)
      for y in 0..<v.height {
        let row = y * rowBytes
        for x in 0..<v.width {
          let n = Int((grain.next() - 0.5) * 2 * Double(v.noise))
          let i = row + x * 4
          p[i] = UInt8(clamping: Int(p[i]) + n)
          p[i + 1] = UInt8(clamping: Int(p[i + 1]) + n)
          p[i + 2] = UInt8(clamping: Int(p[i + 2]) + n)
        }
      }
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
    adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: v.fps))
  }

  input.markAsFinished()
  let done = DispatchSemaphore(value: 0)
  writer.finishWriting { done.signal() }
  done.wait()
  if writer.status != .completed { throw writer.error ?? NSError(domain: "forge", code: 3) }
  let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
  print("wrote \(v.file)  \(v.width)x\(v.height)  \(v.duration)s  \(size / 1024) KB")
}

let args = CommandLine.arguments
guard args.count >= 2 else {
  print("usage: generate-demo-clips <output-dir> [fixtures-dir]")
  exit(1)
}

let outDir = URL(fileURLWithPath: args[1])
try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
try encode(
  Variant(file: "sample-reference.mp4", width: 1280, height: 720, bitrate: 4_200_000, noise: 0,
          duration: LOOP, fps: 30), to: outDir)
try encode(
  Variant(file: "sample-original.mp4", width: 640, height: 360, bitrate: 170_000, noise: 26,
          duration: LOOP, fps: 30), to: outDir)

if args.count >= 3 {
  // Clips that deliberately break one Studio limit each (not shipped with the app).
  let fx = URL(fileURLWithPath: args[2])
  try FileManager.default.createDirectory(at: fx, withIntermediateDirectories: true)
  try encode(
    Variant(file: "too-long-40s.mp4", width: 320, height: 180, bitrate: 90_000, noise: 0,
            duration: 40, fps: 12), to: fx)
  try encode(
    Variant(file: "too-large-1080p.mp4", width: 1920, height: 1080, bitrate: 2_000_000, noise: 0,
            duration: 2, fps: 30), to: fx)
  try encode(
    Variant(file: "portrait-720x1280.mp4", width: 720, height: 1280, bitrate: 900_000, noise: 0,
            duration: 3, fps: 30), to: fx)
}
