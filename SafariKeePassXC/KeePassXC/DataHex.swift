//
//  DataHex.swift
//  SafariKeePassXC
//
//  Hex helpers used by the bridge and its tests.
//

import Foundation

extension Data {
    var hexString: String { map { String(format: "%02x", $0) }.joined() }

    nonisolated init?(hexString: String) {
        guard hexString.count % 2 == 0 else { return nil }
        var data = Data(capacity: hexString.count / 2)
        var index = hexString.startIndex
        while index < hexString.endIndex {
            let next = hexString.index(index, offsetBy: 2)
            guard let byte = UInt8(hexString[index..<next], radix: 16) else { return nil }
            data.append(byte)
            index = next
        }
        self = data
    }
}
