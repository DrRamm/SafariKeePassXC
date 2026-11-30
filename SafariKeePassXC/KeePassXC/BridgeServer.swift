//
//  BridgeServer.swift
//  SafariKeePassXC
//
//  Bridges the sandboxed Safari extension to the KeePassXC client layer.
//  The appex can't reach KeePassXC's socket directly (sandbox), so this
//  listens on a Unix socket in /private/tmp, the only fixed location both the
//  unsandboxed host app and the sandboxed extension can reach.
//
//  Wire format both ways: UInt32 LE length prefix + one UTF-8 JSON object,
//  same {id, action, …} shape the JS side uses.
//

import Foundation
import Security
import os.log

nonisolated enum BridgeSocket {
    // A fixed path under /private/tmp. The extension's entitlement allows
    // network-outbound to that directory; the socket is chmod 0600 and the
    // host verifies the peer's code signature, so other local processes
    // cannot use the bridge.
    static func pathFromHostApp() -> String {
        "/private/tmp/yauheni.tech.SafariKeePassXC.bridge.\(getuid()).sock"
    }
}

/// Identifies the peer of an accepted Unix-socket connection by its code
/// signature. Only the embedded Safari extension appex is allowed to talk to
/// the bridge, even though /private/tmp is reachable by any process.
nonisolated enum BridgePeer {

    private struct Signature {
        let identifier: String
        let cdhash: Data
    }

    // The signing identity of the appex that ships inside this app bundle.
    // It changes with every build, so it is read at runtime instead of
    // hard-coded. Comparing the cdhash (not just the identifier) is what makes
    // this a real authorization check.
    private static let extensionSignature: Signature? = {
        let url = Bundle.main.bundleURL
            .appendingPathComponent("Contents/PlugIns/SafariKeePassXC Extension.appex")
        guard let info = signingInfo(at: url),
              let identifier = info[kSecCodeInfoIdentifier as String] as? String,
              let cdhash = info[kSecCodeInfoUnique as String] as? Data else {
            return nil
        }
        return Signature(identifier: identifier, cdhash: cdhash)
    }()

    static func isExtension(_ fd: Int32) -> Bool {
        guard let expected = extensionSignature else {
            os_log(.error, "BridgePeer: embedded extension signature unavailable")
            return false
        }

        var token = audit_token_t()
        var tokenLength = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &tokenLength) == 0 else {
            return false
        }

        let tokenData = Data(bytes: &token, count: MemoryLayout<audit_token_t>.size)
        var guest: SecCode?
        guard SecCodeCopyGuestWithAttributes(
            nil,
            [kSecGuestAttributeAudit: tokenData] as CFDictionary,
            [],
            &guest
        ) == errSecSuccess, let guest else {
            return false
        }

        var staticCode: SecStaticCode?
        guard SecCodeCopyStaticCode(guest, [], &staticCode) == errSecSuccess,
              let staticCode else {
            return false
        }

        var info: CFDictionary?
        guard SecCodeCopySigningInformation(
            staticCode,
            SecCSFlags(rawValue: kSecCSSigningInformation),
            &info
        ) == errSecSuccess, let dictionary = info as? [String: Any] else {
            return false
        }

        guard dictionary[kSecCodeInfoIdentifier as String] as? String == expected.identifier,
              let cdhash = dictionary[kSecCodeInfoUnique as String] as? Data else {
            return false
        }

        return cdhash == expected.cdhash
    }

    private static func signingInfo(at url: URL) -> [String: Any]? {
        var staticCode: SecStaticCode?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &staticCode) == errSecSuccess,
              let staticCode else {
            return nil
        }

        var info: CFDictionary?
        guard SecCodeCopySigningInformation(
            staticCode,
            SecCSFlags(rawValue: kSecCSSigningInformation),
            &info
        ) == errSecSuccess else {
            return nil
        }

        return info as? [String: Any]
    }
}

actor BridgeServer {

    private static let maxMessageLength = 1024 * 1024

    private var acceptSource: DispatchSourceRead?

    func start() {
        guard acceptSource == nil else { return }

        let path = BridgeSocket.pathFromHostApp()
        // Remove a stale socket from a previous run; bind fails otherwise.
        unlink(path)

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else {
            os_log(.error, "BridgeServer: socket() failed: %{public}@", String(cString: strerror(errno)))
            return
        }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        path.withCString { _ = strcpy(&addr.sun_path.0, $0) }
        let length = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bound = withUnsafePointer(to: &addr) { pointer -> Int32 in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { socketAddress in
                bind(fd, socketAddress, length)
            }
        }
        guard bound == 0 else {
            os_log(.error, "BridgeServer: bind failed: %{public}@", String(cString: strerror(errno)))
            close(fd)
            return
        }

        // Only this user may connect; the peer signature check is the real gate.
        chmod(path, 0o600)

        guard listen(fd, 16) == 0 else {
            os_log(.error, "BridgeServer: listen failed: %{public}@", String(cString: strerror(errno)))
            close(fd)
            unlink(path)
            return
        }

        let source = DispatchSource.makeReadSource(
            fileDescriptor: fd,
            queue: .global(qos: .userInitiated)
        )
        source.setEventHandler {
            let client = accept(fd, nil, nil)
            guard client >= 0 else { return }
            DispatchQueue.global(qos: .userInitiated).async {
                Self.serve(client)
            }
        }
        source.setCancelHandler {
            close(fd)
        }
        source.resume()

        acceptSource = source
        os_log(.default, "BridgeServer listening at %{public}@", path)
    }

    func stop() {
        acceptSource?.cancel()
        acceptSource = nil
        unlink(BridgeSocket.pathFromHostApp())
    }

    // MARK: Connection handling

    private static func serve(_ fd: Int32) {
        defer { close(fd) }

        // Without this, writing to a socket whose peer already closed raises
        // SIGPIPE instead of returning an error.
        var noSigPipe: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))

        var timeout = timeval(tv_sec: 310, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        timeout = timeval(tv_sec: 15, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))

        // Only the embedded extension may use the bridge. The socket lives in
        // /private/tmp, so any local process can reach it; the code signature
        // is what actually authorizes the caller.
        guard BridgePeer.isExtension(fd) else {
            os_log(.error, "BridgeServer: rejected connection from an unidentified process")
            return
        }

        while true {
            do {
                let request = try receiveMessage(fd: fd)
                let response = handle(request)
                try sendMessage(response, fd: fd)
            } catch {
                // Normal end of connection, or a protocol error - either way
                // this connection is done; the extension reconnects as needed.
                return
            }
        }
    }

    private static func handle(_ request: [String: Any]) -> [String: Any] {
        let semaphore = DispatchSemaphore(value: 0)
        var response: [String: Any] = [:]
        Task {
            response = await BridgeRouter.handle(request)
            semaphore.signal()
        }
        semaphore.wait()
        return response
    }

    private static func receiveMessage(fd: Int32) throws -> [String: Any] {
        let header = try receive(exactly: 4, fd: fd)
        let length = header.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }.littleEndian
        guard length > 0 && length <= maxMessageLength else {
            throw BridgeWireError.invalidMessageLength(Int(length))
        }
        let body = try receive(exactly: Int(length), fd: fd)
        guard let json = try JSONSerialization.jsonObject(with: body) as? [String: Any] else {
            throw BridgeWireError.invalidFrame
        }
        return json
    }

    private static func sendMessage(_ message: [String: Any], fd: Int32) throws {
        let body = try JSONSerialization.data(withJSONObject: message)
        var frame = withUnsafeBytes(of: UInt32(body.count).littleEndian) { Data($0) }
        frame.append(body)
        try writeAll(frame, fd: fd)
    }

    private static func receive(exactly count: Int, fd: Int32) throws -> Data {
        var buffer = Data()
        while buffer.count < count {
            var chunk = [UInt8](repeating: 0, count: count - buffer.count)
            let bytesRead = chunk.withUnsafeMutableBytes { rawBuffer in
                Darwin.read(fd, rawBuffer.baseAddress, rawBuffer.count)
            }
            if bytesRead < 0 {
                if errno == EINTR { continue }
                throw BridgeWireError.closed
            }
            if bytesRead == 0 {
                throw BridgeWireError.closed
            }
            buffer.append(contentsOf: chunk[0..<bytesRead])
        }
        return buffer
    }

    private static func writeAll(_ data: Data, fd: Int32) throws {
        try data.withUnsafeBytes { (rawBuffer: UnsafeRawBufferPointer) in
            var offset = 0
            while offset < rawBuffer.count {
                let written = Darwin.write(
                    fd,
                    rawBuffer.baseAddress!.advanced(by: offset),
                    rawBuffer.count - offset
                )
                if written < 0 {
                    if errno == EINTR { continue }
                    throw BridgeWireError.closed
                }
                if written == 0 {
                    throw BridgeWireError.closed
                }
                offset += written
            }
        }
    }

    enum BridgeWireError: Error {
        case invalidMessageLength(Int)
        case invalidFrame
        case closed
    }
}

// MARK: - Router

nonisolated enum BridgeRouter {

    static func handle(_ request: [String: Any]) async -> [String: Any] {
        let id = request["id"] as? Int
        guard let action = request["action"] as? String else {
            return failure(id: id, error: "invalid_request")
        }

        let client = KeePassXCClient.shared
        do {
            switch action {
            case "ping":
                return success(id: id, result: await client.ping())

            case "status":
                let status = await client.status()
                var result: [String: Any] = [
                    "connected": status.connected,
                    "associated": status.associated,
                ]
                if let hash = status.databaseHash { result["databaseHash"] = hash }
                if let version = status.keePassXCVersion { result["keePassXCVersion"] = version }
                if let error = status.error { result["error"] = error }
                return success(id: id, result: result)

            case "associate":
                let association = try await client.associate()
                return success(id: id, result: ["id": association.id])

            case "get-logins":
                guard let url = request["url"] as? String, !url.isEmpty else {
                    return failure(id: id, error: "missing_url")
                }
                let entries = try await client.getLogins(for: url,
                                                         submitUrl: request["submitUrl"] as? String)
                return success(id: id, result: [
                    "count": entries.count,
                    "entries": entries.map { entry -> [String: Any] in
                        var dict: [String: Any] = [
                            "name": entry.name,
                            "login": entry.login,
                            "password": entry.password,
                            "uuid": entry.uuid,
                            "expired": entry.expired,
                        ]
                        if let group = entry.group { dict["group"] = group }
                        if let totp = entry.totp { dict["totp"] = totp }
                        return dict
                    },
                ])

            case "set-login":
                guard let url = request["url"] as? String, !url.isEmpty,
                      let login = request["login"] as? String,
                      let password = request["password"] as? String, !password.isEmpty else {
                    return failure(id: id, error: "missing_fields")
                }
                try await client.setLogin(url: url,
                                          submitUrl: request["submitUrl"] as? String,
                                          login: login,
                                          password: password,
                                          uuid: request["uuid"] as? String,
                                          group: request["group"] as? String,
                                          groupUuid: request["groupUuid"] as? String)
                return success(id: id, result: [:])

            case "get-database-groups":
                let groups = try await client.databaseGroups()
                return success(id: id, result: [
                    "groups": groups.map { ["name": $0.name, "uuid": $0.uuid] },
                ])

            case "get-database-entries":
                let entries = try await client.databaseEntries()
                return success(id: id, result: [
                    "entries": entries.map { entry -> [String: Any] in
                        [
                            "name": entry.name,
                            "url": entry.url,
                            "uuid": entry.uuid,
                        ]
                    },
                ])

            case "generate-password":
                let password = try await client.generatePassword()
                return success(id: id, result: ["password": password])

            case "passkeys-register", "passkeys-get":
                guard let origin = request["origin"] as? String,
                      let publicKey = request["publicKey"] as? [String: Any] else {
                    return failure(id: id, error: "missing_fields")
                }
                try PasskeyRequest.validate(
                    action: action,
                    origin: origin,
                    publicKey: publicKey
                )
                let passkeyResponse: [String: Any]
                if action == "passkeys-register" {
                    passkeyResponse = try await client.passkeysRegister(
                        origin: origin,
                        publicKey: publicKey
                    )
                } else {
                    passkeyResponse = try await client.passkeysGet(
                        origin: origin,
                        publicKey: publicKey
                    )
                }
                return success(id: id, result: ["response": passkeyResponse])

            default:
                return failure(id: id, error: "unknown_action: \(action)")
            }
        } catch {
            let message = (error as? LocalizedError)?.errorDescription ?? String(describing: error)
            os_log(.error, "BridgeRouter: action %{public}@ failed: %{public}@", action, message)
            return failure(id: id, error: message)
        }
    }

    private static func success(id: Int?, result: [String: Any]) -> [String: Any] {
        var response: [String: Any] = ["success": true, "result": result]
        if let id { response["id"] = id }
        return response
    }

    private static func failure(id: Int?, error: String) -> [String: Any] {
        var response: [String: Any] = ["success": false, "error": error]
        if let id { response["id"] = id }
        return response
    }
}
