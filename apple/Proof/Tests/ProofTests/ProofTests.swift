import Foundation
import Testing
@testable import Proof

@Suite struct ProofTests {
  let checker = Checker()

  @Test func `checks this phone's own permissions, and refuses them changed`() async throws {
    let held = try await checker.held()
    #expect(held.count == 3)
    for one in held {
      var got = one.received
      let answer = try await checker.check(got)
      #expect(answer.verdict == .good)
      #expect(answer.title == one.title)
      got.status = nil
      #expect(try await checker.check(got).verdict == .named)
      got.rest[40] ^= 1
      #expect(try await checker.check(got).verdict == .bad)
    }
  }

  @Test func `knows a mark of a permission it holds and of one it doesn't`() async throws {
    let id = try #require(Data(hex: try await checker.held()[0].id))
    #expect(try await checker.check([1] + id).title == "Merge a pull request")
    #expect(try await checker.check([1] + [UInt8](repeating: 7, count: 32)).title == nil)
    #expect(try await checker.check([3, 255]).verdict == .bad)
  }

  @Test func `takes nothing but an answer once it has asked`() async throws {
    let asked = try await checker.challenge()
    #expect(asked.code.count == 8)
    #expect(try await checker.check([1] + [UInt8](repeating: 7, count: 32), asked: asked).headline == "Not an answer to you")
  }

  private struct Vector: Decodable {
    struct Given: Codable { var rest: String; var status: String? }
    let seal, named, user, address, rest: String
    let given: Given
  }

  @Test func `fetches what an online seal means, and nothing else`() async throws {
    let v = try JSONDecoder().decode(Vector.self, from: Data(contentsOf: Bundle.module.url(forResource: "online", withExtension: "json")!))
    let body = try JSONEncoder().encode(v.given)
    func at(_ base: String, _ body: Data, _ status: Int = 200) -> Online {
      Online(base: URL(string: base)!) { request in
        let path = request.url!.path()
        return path == "/handoff/\(v.address)" || path == "/api/u/\(v.user)/handoff/\(v.address)" ? (body, status) : (Data(), 404)
      }
    }
    let seal = [UInt8](Data(hex: v.seal)!)
    let named = [UInt8](Data(hex: v.named)!)
    let got = try await at("https://trial.example", body).fetch(seal)
    #expect(got.rest == Data(hex: v.rest))
    #expect(got.status != nil)
    #expect(try await at("https://okayed.example.com", body).fetch(named) == got)
    await #expect(throws: Online.Trouble.unknownHost("okayed.example.com")) { try await at("https://trial.example", body).fetch(named) }
    await #expect(throws: Online.Trouble.notThere) { try await at("https://trial.example", body, 404).fetch(seal) }
    // The status in the rest's place is locked by the same key, and still isn't the rest.
    let swapped = try JSONEncoder().encode(Vector.Given(rest: v.given.status!, status: nil))
    await #expect(throws: Online.Trouble.notRead) { try await at("https://trial.example", swapped).fetch(seal) }
  }
}
