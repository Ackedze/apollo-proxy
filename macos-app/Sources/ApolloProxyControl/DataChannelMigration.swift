import Foundation

enum DataChannelMigration {
    static func replacement(configured: String?, bundled: String?, previousRuntimeIDs: [String]) -> String? {
        guard let bundled, URL(string: bundled)?.scheme == "https", configured != bundled else { return nil }
        let prefix = "https://raw.githubusercontent.com/Ackedze/design-system_ab/main/"
        var defaults: Set<String> = [prefix + "apollo/data-packages/current.json",
                                     prefix + "apollo/channels/stable/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.23/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.24/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.25/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.26/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.27/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.28/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.29/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.30/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.31/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.44/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.45/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.46/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.47/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.51/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.52/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.53/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.55/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.60/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.61/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.63/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.64/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.67/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.72/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.73/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.74/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.75/data-packages/current.json",
                                     prefix + "apollo/channels/editorial-test/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.38/data-packages/current.json",
                                     prefix + "apollo/proxy-releases/1.4.38-ux-writer.1/data-packages/current.json"]
        for id in previousRuntimeIDs where id.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil {
            defaults.insert(prefix + "apollo/runtimes/" + id + "/data-packages/current.json")
        }
        guard configured == nil || configured == "" || defaults.contains(configured!) else { return nil }
        return bundled
    }
}
