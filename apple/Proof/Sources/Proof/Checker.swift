import CryptoKit
import Foundation
import JavaScriptCore

/// What a check comes to. A proof is `good` only if a key this phone knew signed that it was, in the last minute.
public enum Verdict: String, Codable, Sendable {
  case good, named, old, bad
}

/// A check's answer, in words for a person.
public struct Answer: Codable, Equatable, Sendable {
  public struct Line: Codable, Hashable, Sendable {
    public enum Mark: String, Codable, Sendable { case yes, no, none }
    public let mark: Mark
    public let text: String

    public init(mark: Mark, text: String) {
      (self.mark, self.text) = (mark, text)
    }
  }
  public let verdict: Verdict
  public let headline: String
  /// What it allows, when the proof says: `github.pr.merge`, and that in words.
  public let act: String?
  public let title: String?
  public let `where`: String?
  public let lines: [Line]

  public init(verdict: Verdict, headline: String, act: String? = nil, title: String? = nil, where place: String? = nil, lines: [Line] = []) {
    (self.verdict, self.headline, self.act, self.title, self.where, self.lines) = (verdict, headline, act, title, place, lines)
  }
}

/// What came another way than through a seal's lines: the rest, the issuer's newest status, and an event that the
/// approving device signed for this meeting (docs/handoff.md).
public struct Received: Equatable, Sendable {
  public var rest: Data
  public var status: Data?
  public var present: Data?

  public init(rest: Data, status: Data? = nil, present: Data? = nil) {
    (self.rest, self.status, self.present) = (rest, status, present)
  }
}

/// A question this phone sets before it takes an answer: eight letters and digits nobody could guess.
public struct Challenge: Codable, Equatable, Sendable {
  public let code: String
  public let who: String?
}

/// A permission this phone can show another, with what's behind its seal.
public struct Held: Codable, Identifiable, Sendable {
  public let id: String
  public let act: String
  public let title: String
  public let `where`: String
  private let rest: String
  private let status: String
  public var received: Received { Received(rest: Data(hex: rest) ?? Data(), status: Data(status.utf8)) }
}

public struct CheckError: Error, Equatable {
  public let why: String
}

/// The checks, in a JavaScript context of their own that has nothing in it but them. The permissions and keys it knows
/// are the trial site's, so nothing here says anything about a real one yet.
public actor Checker {
  private var context: JSContext?
  /// The trial permissions are made anew each day.
  private var day = 0

  public init() {}

  /// What a seal's bytes show. With a challenge, nothing is good but an answer to it.
  public func check(_ seal: [UInt8], asked: Challenge? = nil) async throws -> Answer {
    var args = [Data(seal).hex]
    if let asked { args.append(String(decoding: try JSONEncoder().encode(asked), as: UTF8.self)) }
    return try await ask("check", args)
  }

  public func check(_ got: Received) async throws -> Answer {
    try await ask("checkBehind", [got.rest.hex, got.status.map { String(decoding: $0, as: UTF8.self) }, got.present.map { String(decoding: $0, as: UTF8.self) }])
  }

  public func challenge() async throws -> Challenge { try await ask("challenge", []) }

  /// This phone's permissions, each with a status signed just now.
  public func held() async throws -> [Held] { try await ask("offers", []) }

  /// Loading the checks takes a moment, best spent before the first seal is read.
  public func warmUp() { _ = try? ready() }

  private func ready() throws -> JSContext {
    let today = Int(Date().timeIntervalSince1970) / 86400
    if let context, day == today { return context }
    guard let context = JSContext(), let url = Bundle.module.url(forResource: "check", withExtension: "js") else { throw CheckError(why: "the checks are missing") }
    let random: @convention(block) (Int) -> [Int] = { n in
      guard (0...4096).contains(n) else { return [] }
      var bytes = SystemRandomNumberGenerator()
      return (0..<n).map { _ in Int(UInt8.random(in: 0...255, using: &bytes)) }
    }
    context.setObject(random, forKeyedSubscript: "random" as NSString)
    context.evaluateScript(try String(contentsOf: url, encoding: .utf8), withSourceURL: url)
    if let wrong = context.exception { throw CheckError(why: wrong.toString()) }
    self.context = context
    day = today
    return context
  }

  private func ask<T: Decodable & Sendable>(_ call: String, _ args: [String?]) async throws -> T {
    let context = try ready()
    // Nothing in the script waits for anything outside it, so the answer has come by the time the call returns.
    let box = Box()
    let done: @convention(block) (String) -> Void = { box.result = .success($0) }
    let failed: @convention(block) (String) -> Void = { box.result = .failure(CheckError(why: $0)) }
    context.exception = nil
    // A missing one goes in as undefined, which NSNull wouldn't be.
    let list = args.map { $0.map { JSValue(object: $0, in: context) as Any } ?? JSValue(undefinedIn: context) as Any }
    context.objectForKeyedSubscript("ask").call(withArguments: [call, list, JSValue(object: done, in: context) as Any, JSValue(object: failed, in: context) as Any])
    if let wrong = context.exception { throw CheckError(why: wrong.toString()) }
    guard let result = box.result else { throw CheckError(why: "the check gave no answer") }
    return try JSONDecoder().decode(T.self, from: Data(try result.get().utf8))
  }

  private final class Box {
    var result: Result<String, CheckError>?
  }
}

extension Data {
  init?(hex: String) {
    let digits = hex.utf8.map { c -> UInt8 in
      switch c {
      case 48...57: c - 48
      case 97...102: c - 87
      default: 255
      }
    }
    guard digits.count.isMultiple(of: 2), !digits.contains(255) else { return nil }
    self.init(stride(from: 0, to: digits.count, by: 2).map { digits[$0] << 4 | digits[$0 + 1] })
  }

  var hex: String { map { ($0 < 16 ? "0" : "") + String($0, radix: 16) }.joined() }

  init?(base64url: String) {
    var text = base64url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    text += String(repeating: "=", count: (4 - text.count % 4) % 4)
    self.init(base64Encoded: text)
  }
}
