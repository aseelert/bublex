import Foundation

var failures = 0
func check(_ ok: Bool, _ what: String) {
    if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failures += 1 }
}

let base = URL(string: "http://localhost:5173/")!
func target(_ asked: String?, _ open: String?) -> String {
    WindowLogic.target(base: base, asked: asked, open: open.flatMap { URL(string: $0) }).absoluteString
}

// which page
check(target(nil, nil) == "http://localhost:5173/", "first start opens the start page")
check(target(nil, "http://localhost:5173/settings?section=backup#top") == "http://localhost:5173/settings?section=backup#top", "a restart keeps the open page")
check(target("/today", "http://localhost:5173/settings") == "http://localhost:5173/today", "a notification wins over the open page")
check(target("/?account=1&note=2", nil) == "http://localhost:5173/?account=1&note=2", "a notification at the start opens its page")
check(target(nil, "https://nas.example.com:8000/today") == "http://localhost:5173/", "a page of another server is not carried over")
check(target(nil, "http://localhost:8000/docs") == "http://localhost:5173/", "another port is another server")
check(target("//evil.example.com/x", nil) == "http://localhost:5173/", "never an address of another server")
check(target(nil, "about:blank") == "http://localhost:5173/", "an empty page is no page")
check(target(nil, "http://localhost:5173/search?q=a%20b%26c") == "http://localhost:5173/search?q=a%20b%26c", "escaped characters stay as they are")

// where the project is
let home = "/Users/alex"
func folder(_ custom: String?, _ has: String...) -> String { WindowLogic.projectFolder(custom: custom, home: home) { has.contains($0) } }
check(folder(nil, "/Users/alex/Projects/bublex") == "/Users/alex/Projects/bublex", "finds the folder by its script")
check(folder("", "/Users/alex/Documents/bublex") == "/Users/alex/Documents/bublex", "an empty setting means: look for it")
check(folder("/Volumes/Work/bublex", "/Users/alex/GitHub/bublex") == "/Volumes/Work/bublex", "the folder from Settings wins")
check(folder(" ~/x ") == ("~/x" as NSString).expandingTildeInPath, "~ and spaces are understood")
check(folder(nil) == "/Users/alex/GitHub/bublex", "nothing found: the usual folder")

if failures > 0 { print("\(failures) failed"); exit(1) }
print("all checks passed")
