import Foundation

/// Snapshot of everything Bublex runs, as reported by `scripts/bublex.sh status --json`.
/// The script is the single source of truth, so the app and the terminal always agree.
struct ServiceStatus: Decodable {
    struct Backend: Decodable {
        let running: Bool
        let pid: Int?
        let port: Int
        let url: String
        let docsUrl: String
    }

    struct Frontend: Decodable {
        let running: Bool
        let pid: Int?
        let port: Int
        let url: String
    }

    struct MCP: Decodable {
        let available: Bool
        let url: String
        let tools: Int?
        /// Bearer token for /mcp (BL-001), present while the backend runs. Never shown, only used for the copied command.
        let token: String?
        let tokenRequired: Bool?
    }

    struct Ollama: Decodable {
        let connected: Bool
        let url: String
        let models: Int
        let chatModel: String?
        let embeddingModel: String?
        let error: String?
    }

    struct PythonEnv: Decodable {
        let venv: String
        let version: String?
        let ok: Bool
        let expected: String
        let legacyVenv: Bool
    }

    let overall: String
    let backend: Backend
    let frontend: Frontend
    let mcp: MCP
    let ollama: Ollama
    let python: PythonEnv
    let project: String
    let logsDir: String

    var allRunning: Bool { backend.running && frontend.running }
    var anyRunning: Bool { backend.running || frontend.running }

    /// The command that registers the MCP server with Claude Code for every project.
    var claudeCommand: String {
        var command = "claude mcp add --transport http --scope user bublex \(mcp.url)"
        if let token = mcp.token, mcp.tokenRequired ?? true {
            command += " --header \"Authorization: Bearer \(token)\""
        }
        return command
    }
}

enum StatusChecker {
    /// Decodes the JSON printed by `bublex.sh status --json`.
    static func parse(_ data: Data) -> ServiceStatus? {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try? decoder.decode(ServiceStatus.self, from: data)
    }
}

// Made with Bob
