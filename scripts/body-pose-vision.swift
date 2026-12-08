// Local-only body joints. JPEG arrives over stdin; no image is persisted.
import Foundation
import Vision
import ImageIO
import CoreGraphics
let data = FileHandle.standardInput.readDataToEndOfFile()
guard data.count > 3, data.count <= 3 * 1024 * 1024,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(2) }
let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
let orientation = CGImagePropertyOrientation(rawValue: (properties?[kCGImagePropertyOrientation] as? NSNumber)?.uint32Value ?? 1) ?? .up
let request = VNDetectHumanBodyPoseRequest()
request.usesCPUOnly = true
do {
    try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
    let names: [(String, VNHumanBodyPoseObservation.JointName)] = [
        ("leftShoulder", .leftShoulder), ("rightShoulder", .rightShoulder),
        ("leftHip", .leftHip), ("rightHip", .rightHip),
        ("leftKnee", .leftKnee), ("rightKnee", .rightKnee),
        ("leftAnkle", .leftAnkle), ("rightAnkle", .rightAnkle)]
    let bodies = try (request.results ?? []).prefix(32).map { observation -> [String: [String: Double]] in
        var joints: [String: [String: Double]] = [:]
        for (name, joint) in names {
            let p = try observation.recognizedPoint(joint)
            joints[name] = ["x": Double(p.location.x), "y": 1 - Double(p.location.y), "confidence": Double(p.confidence)]
        }
        return joints
    }
    let output = try JSONSerialization.data(withJSONObject: ["bodies": bodies])
    FileHandle.standardOutput.write(output)
} catch { exit(3) }
