import CryptoKit
import Foundation

// A proof too large for a seal, fetched by the 32 bytes that were in one (docs/handoff.md). A port of `fetchHandoff`
// and `unlock` in packages/grant/src/handoff.ts.

public struct Online: Sendable {
  public enum Trouble: Error, Equatable {
    /// The seal names a server this phone wasn't told to ask.
    case unknownHost(String)
    /// Nothing is kept there any more, or it never was: the phone that showed the seal may be near instead.
    case notThere
    case notRead
  }

  /// A seal's hash, and whose okayed to ask when it says.
  struct Seal: Equatable {
    let hash: Data
    let host: String?
    let user: String?

    init?(_ bytes: [UInt8]) {
      guard bytes.count >= 33, bytes[0] == 9 else { return nil }
      hash = Data(bytes[1..<33])
      if bytes.count == 33 {
        (host, user) = (nil, nil)
        return
      }
      guard bytes.count > 49, let name = String(validating: bytes[49...], as: UTF8.self), name.utf8.count <= 30,
        name.wholeMatch(of: /(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}/) != nil
      else { return nil }
      host = name
      user = Data(bytes[33..<49]).hex
    }
  }

  /// Where to ask when a seal doesn't say, and the only server that's ever asked.
  let base: URL
  let get: @Sendable (URLRequest) async throws -> (Data, Int)

  public init(base: URL, get: @escaping @Sendable (URLRequest) async throws -> (Data, Int) = Online.overTheNetwork) {
    self.base = base
    self.get = get
  }

  public func fetch(_ seal: [UInt8], timeout: TimeInterval = 5) async throws -> Received {
    guard let seal = Seal(seal) else { throw Trouble.notRead }
    var from = base
    if let host = seal.host, let user = seal.user {
      guard host == base.host() else { throw Trouble.unknownHost(host) }
      from = base.appending(path: "api/u/\(user)")
    }
    let address = Self.derive(seal.hash, "address", 16).withUnsafeBytes { Data($0) }.hex
    var request = URLRequest(url: from.appending(path: "handoff/\(address)"))
    request.timeoutInterval = timeout
    request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    let (data, status) = try await get(request)
    if status == 404 { throw Trouble.notThere }
    struct Given: Decodable { let rest: String; let status: String? }
    guard status == 200, data.count <= 131_072, let given = try? JSONDecoder().decode(Given.self, from: data) else { throw Trouble.notRead }
    let rest = try Self.unlock(seal.hash, "rest", given.rest)
    // It doesn't matter who kept it, since it has to be what the seal meant.
    guard Data(SHA256.hash(data: Data("okayed/v0/handoff\n".utf8) + rest)) == seal.hash else { throw Trouble.notRead }
    return Received(rest: rest, status: try given.status.map { try Self.unlock(seal.hash, "status", $0) })
  }

  private static func derive(_ hash: Data, _ what: String, _ bytes: Int) -> SymmetricKey {
    HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: hash), info: Data("okayed/v0/handoff/\(what)".utf8), outputByteCount: bytes)
  }

  private static func unlock(_ hash: Data, _ what: String, _ text: String) throws -> Data {
    guard let locked = Data(base64url: text), let box = try? AES.GCM.SealedBox(combined: locked),
      let open = try? AES.GCM.open(box, using: derive(hash, "key", 32), authenticating: Data(what.utf8))
    else { throw Trouble.notRead }
    return open
  }

  /// No cookies, nothing kept, and no following a server that sends the phone somewhere nobody allowed.
  public static let overTheNetwork: @Sendable (URLRequest) async throws -> (Data, Int) = { request in
    let (data, response) = try await session.data(for: request)
    return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
  }

  private static let session = URLSession(configuration: .ephemeral, delegate: StayPut(), delegateQueue: nil)

  private final class StayPut: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
      completionHandler(nil)
    }
  }
}
