//
//  AssociationStore.swift
//  SafariKeePassXC Extension
//
//  Stores the KeePassXC association (database id + id public key) in the
//  Keychain.
//

import Foundation
import Security

nonisolated struct Association: Codable, Sendable {
    let id: String
    let publicKey: String
}

nonisolated struct AssociationStore {

    private static let service = "yauheni.tech.SafariKeePassXC"
    private static let account = "keepassxc-association"

    func load() -> Association? {
        if let association = read(dataProtection: true) {
            return association
        }
        guard let legacy = read(dataProtection: false) else { return nil }
        // Move the default-Keychain item to the data-protection keychain when
        // this build supports it; unsigned builds keep using the default one.
        if (try? saveToDataProtection(legacy)) != nil {
            deleteLegacy()
        }
        return legacy
    }

    private func read(dataProtection: Bool) -> Association? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        if dataProtection {
            query[kSecUseDataProtectionKeychain as String] = true
        }
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let association = try? JSONDecoder().decode(Association.self, from: data) else {
            return nil
        }
        return association
    }

    private func deleteLegacy() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
        ]
        SecItemDelete(query as CFDictionary)
    }

    func save(_ association: Association) throws {
        deleteDataProtectionItem()
        deleteLegacy()

        if add(association, dataProtection: true) == errSecSuccess {
            return
        }

        // An unsigned/ad-hoc build cannot use the data-protection keychain
        // (it needs a keychain-access-groups entitlement), so fall back to the
        // default Keychain. The item stays on this Mac either way.
        let status = add(association, dataProtection: false)
        guard status == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status),
                          userInfo: [NSLocalizedDescriptionKey: "keychain_save_failed"])
        }
    }

    private func saveToDataProtection(_ association: Association) throws {
        deleteDataProtectionItem()
        let status = add(association, dataProtection: true)
        guard status == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status),
                          userInfo: [NSLocalizedDescriptionKey: "keychain_save_failed"])
        }
    }

    private func add(_ association: Association, dataProtection: Bool) -> OSStatus {
        guard let data = try? JSONEncoder().encode(association) else {
            return errSecParam
        }
        var attributes: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        if dataProtection {
            attributes[kSecUseDataProtectionKeychain as String] = true
        }
        return SecItemAdd(attributes as CFDictionary, nil)
    }

    func clear() {
        deleteDataProtectionItem()
        deleteLegacy()
    }

    private func deleteDataProtectionItem() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
            kSecUseDataProtectionKeychain as String: true,
        ]
        SecItemDelete(query as CFDictionary)
    }
}
