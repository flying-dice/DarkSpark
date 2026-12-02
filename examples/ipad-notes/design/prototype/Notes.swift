// Notes: a single-file SwiftUI prototype of the Notes app for iOS and iPadOS 27 (Liquid Glass), after
// designs/002-notes-window.md. It replaces the macOS prototype, which drew the iOS 18.2 look by hand.
//
// This one is a real iOS app built from system components only (NavigationSplitView, List, searchable, toolbar, Menu,
// alert, sheet, ContentUnavailableView), so Liquid Glass comes from the OS, not from this file. The only colour set
// here is the app tint. The engine below (rules, limits, sample data, agent operations) is the macOS prototype's,
// unchanged, so the behaviour and wording are the same as the requirements.
//
// Build, install and screenshot on a simulator: `bun run prototype` (see design/README.md). By hand:
//   xcrun swiftc -parse-as-library -swift-version 5 -O -sdk $(xcrun --sdk iphonesimulator --show-sdk-path) \
//     -target arm64-apple-ios27.0-simulator Notes.swift -o Notes
//
// Launch arguments: `--keys 'many,select:1'` scripts a state, in order. Tokens:
//   many | empty | loadfail | view:<all|deleted|folder name> | select:<note id> | col:sidebar|content|detail
//   | search:<text> | newnote | failed | menu:move | alert:deletefolder|forever | newfolder | newfolder-error
//   | newfolder-long | longcontent | toast:deleted
// The clock is fixed at Tuesday 9 June 2026, 10:30 so renders are repeatable.

import SwiftUI
import UIKit

// MARK: - Engine (no UI, so --selftest can drive it)

struct Note: Equatable, Identifiable { var id: Int; var folder: Int; var body: String; var pinned = false; var edited: Date; var deleted: Date? = nil }
struct Folder: Equatable, Identifiable { var id: Int; var name: String }
enum Limits { static let body = 20_000, folder = 60, title = 120, search = 100, keepDays = 30 }

nonisolated(unsafe) var cal: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; c.locale = Locale(identifier: "en_GB"); return c }()
func at(_ y: Int, _ m: Int, _ d: Int, _ h: Int = 9, _ mi: Int = 0) -> Date { cal.date(from: DateComponents(year: y, month: m, day: d, hour: h, minute: mi))! }
let clock = at(2026, 6, 9, 10, 30)
func fmt(_ f: String, _ d: Date) -> String { let x = DateFormatter(); x.calendar = cal; x.locale = cal.locale; x.timeZone = cal.timeZone; x.dateFormat = f; return x.string(from: d) }
func dayGap(_ d: Date, now: Date = clock) -> Int { cal.dateComponents([.day], from: cal.startOfDay(for: d), to: cal.startOfDay(for: now)).day ?? 0 }

/// Non-blank lines of a body, trimmed (any kind of line break).
func lines(_ body: String) -> [String] { body.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
/// Every search word must appear somewhere in the text, in any order, ignoring case.
func matchesWords(_ body: String, _ query: String) -> Bool {
    let words = query.lowercased().split(whereSeparator: \.isWhitespace); let b = body.lowercased()
    return !words.isEmpty && words.allSatisfy { b.contains($0) }
}
func limitNote(_ n: Int) -> String? {
    n >= Limits.body ? "The limit is 20,000 characters. Text beyond it is not kept." : n >= 19_000 ? "\(n.formatted()) of 20,000 characters" : nil
}
func noteTitle(of body: String) -> String { let t = lines(body).first ?? ""; return t.isEmpty ? "New Note" : String(t.prefix(Limits.title)) }
func notePreview(of body: String) -> String { let l = lines(body); return l.count > 1 ? l[1] : "No additional text" }
func isBlank(_ body: String) -> Bool { body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
func errorText<T>(_ r: Result<T, AgentError>) -> String? { if case .failure(let e) = r { return e.message }; return nil }
func byName(_ a: String, _ b: String) -> Bool { a.localizedStandardCompare(b) == .orderedAscending }

/// The list's row time: the time today, "Yesterday", the weekday this week, else dd/mm/yyyy.
func rowTime(_ d: Date, now: Date = clock) -> String {
    let g = dayGap(d, now: now)
    if g == 0 { return fmt("HH:mm", d) }
    if g == 1 { return "Yesterday" }
    if g > 1 && g < 7 { return fmt("EEEE", d) }
    return fmt("dd/MM/yyyy", d)
}
func editedLine(_ d: Date) -> String { "Edited " + fmt("d MMMM yyyy", d) + " at " + fmt("HH:mm", d) }
/// Group heading: Pinned, Today, Yesterday, Previous 7 Days, Previous 30 Days, then the month (this year) or the year.
func heading(_ n: Note, now: Date = clock) -> String {
    if n.pinned { return "Pinned" }
    let g = dayGap(n.edited, now: now)
    if g == 0 { return "Today" }; if g == 1 { return "Yesterday" }; if g <= 7 { return "Previous 7 Days" }; if g <= 30 { return "Previous 30 Days" }
    return cal.component(.year, from: n.edited) == cal.component(.year, from: now) ? fmt("MMMM", n.edited) : fmt("yyyy", n.edited)
}
func grouped(_ notes: [Note], now: Date = clock) -> [(heading: String, notes: [Note])] {
    let sorted = notes.sorted { $0.edited > $1.edited }
    var out: [(heading: String, notes: [Note])] = []
    for n in sorted.filter({ $0.pinned }) + sorted.filter({ !$0.pinned }) {
        let h = heading(n, now: now)
        if let i = out.firstIndex(where: { $0.heading == h }) { out[i].notes.append(n) } else { out.append((h, [n])) }
    }
    return out
}

/// One sentence, the first problem; nil when fine. Blank is not an error (it only gates the button).
func checkFolder(_ raw: String, others: [String]) -> String? {
    let n = raw.trimmingCharacters(in: .whitespaces)
    if n.isEmpty { return nil }
    if n.count > Limits.folder { return "Use \(Limits.folder) characters or fewer." }
    if ["all notes", "recently deleted"].contains(n.lowercased()) { return "“\(n)” is already a place in Notes. Choose another name." }
    if others.contains(where: { $0.lowercased() == n.lowercased() }) { return "There is already a folder called “\(n)”." }
    return nil
}

enum Where: Equatable { case all, folder(Int), deleted }
enum Col { case sidebar, content, detail }
enum Alert: Equatable { case deleteFolder(Int), deleteForever(Int) }
enum MoveMenu: Equatable { case move }
struct AgentError: Error, Equatable { var message: String }
struct AgentNote: Equatable { var id: Int; var title: String; var preview: String; var folder: String; var pinned: Bool; var edited: Date }

let sampleFolders = [Folder(id: 1, name: "Notes"), Folder(id: 2, name: "Work"), Folder(id: 3, name: "Recipes")]
let sampleNotes: [Note] = [
    Note(id: 1, folder: 1, body: "Groceries\nOat milk, eggs, spinach, lemons\n\n- Sourdough from the market\n- Coffee beans (the dark roast)\n- Candles for Sunday", pinned: true, edited: at(2026, 6, 9, 9, 41)),
    Note(id: 2, folder: 1, body: "Trip to Lisbon\nFlights Thursday 18:40, hotel near Alfama\n\nPack: adapter, walking shoes, the good camera.\nBook the tram 28 early, it gets crowded after ten.", edited: at(2026, 6, 8, 20, 5)),
    Note(id: 3, folder: 2, body: "Standup notes\nBlocked on the API review until Wednesday\n\n- Ship the export fix\n- Ask Priya about the rollout window", pinned: true, edited: at(2026, 6, 9, 8, 15)),
    Note(id: 4, folder: 3, body: "Sourdough starter\nFeed twice a day at 1:1:1 until it doubles in four hours.\n\nDiscard half before each feed.", edited: at(2026, 6, 6, 18, 30)),
    Note(id: 5, folder: 2, body: "Quarterly goals\nFewer meetings, longer focus blocks\n\n1. Finish the migration\n2. Write the onboarding guide\n3. Mentor two people", edited: at(2026, 5, 28, 14, 0)),
    Note(id: 6, folder: 1, body: "Book list\nThe Overstory, Piranesi, The Dispossessed", edited: at(2026, 4, 2, 21, 10)),
    Note(id: 7, folder: 1, body: "Gift ideas for Sam\nA field notebook, good pencils, the print from the market", edited: at(2025, 12, 3, 19, 0)),
    Note(id: 8, folder: 3, body: "Pancakes\nOne cup flour, one egg, one cup milk, a pinch of salt.", edited: at(2026, 6, 9, 7, 50)),
    Note(id: 9, folder: 1, body: "Old shopping list\nBatteries, string, tape", edited: at(2026, 6, 3, 12, 0), deleted: at(2026, 6, 4, 9, 0)),
    Note(id: 10, folder: 2, body: "Draft email to the landlord\nHi, the boiler has been making a noise since Monday.", edited: at(2026, 5, 18, 16, 20), deleted: at(2026, 5, 20, 9, 0)),
]

/// The long-content fixture (decision 010 and the index's "No sideways overflow"): a folder name at the 60-character
/// limit, and a note whose first line (137 characters), second line (a 140-character link) and body hold strings no
/// screen can show on one line. None of it has a space to break at.
let longFolderName = "Quarterly-planning-roadmap-reviews-and-retrospectives-2026-1"
let longFirstLine = "ThisIsOneVeryLongFirstLineWithNoSpacesInItAtAllSoItRunsFarPastTheEdgeOfAnyPhoneScreenAndHasToBeCutShortInTheListRowButShownWholeInTheNote"
let longLink = "https://example.com/projects/quarterly-planning/roadmap/reviews?owner=sam&from=2026-04-01&to=2026-06-30&view=timeline&include=retrospectives"
let longToken = "a3f9c2e1b7d84056a3f9c2e1b7d84056a3f9c2e1b7d84056a3f9c2e1b7d84056a3f9c2e1b7d84056"
let longNewFolderName = String(repeating: "x", count: 70)
let longNotes: [Note] = [
    Note(id: 11, folder: 4, body: longFirstLine + "\n" + longLink + "\n\nThe plan is in the link above. Keep this token somewhere safe:\n" + longToken + "\n\nNothing else changes until the review.", edited: at(2026, 6, 9, 10, 5)),
    Note(id: 12, folder: 4, body: "Short note\nIn the folder with the long name", edited: at(2026, 6, 9, 9, 55)),
]

@MainActor final class Model: ObservableObject {
    @Published var folders: [Folder] = sampleFolders
    @Published var notes: [Note] = sampleNotes
    @Published var location: Where = .all
    @Published var query = ""
    @Published var selected: Int?
    @Published var draft: String?               // typed, not yet saved
    @Published var column: Col = .sidebar
    @Published var sheet: String?               // the New Folder name, when the sheet is open
    @Published var alert: Alert?
    @Published var menu: MoveMenu?
    @Published var sidebarOverlay = false
    @Published var loadFailed = false
    @Published var banner: String?
    var failNextSave = false
    var undoNote: Note?
    @Published var toast: String?
    var nextId = 100
    var now: Date = clock

    var first: Folder? { folders.first }
    func folderName(_ id: Int) -> String { folders.first { $0.id == id }?.name ?? first?.name ?? "" }
    var live: [Note] { notes.filter { $0.deleted == nil } }
    var trashed: [Note] { notes.filter { $0.deleted != nil } }
    func count(_ w: Where) -> Int {
        switch w { case .all: live.count; case .folder(let f): live.filter { $0.folder == f }.count; case .deleted: trashed.count }
    }
    var searching: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty && location != .deleted }
    func matches(_ n: Note) -> Bool { matchesWords(n.body, query) }
    /// The notes the list shows: a search covers every folder; otherwise the chosen place.
    var visible: [Note] {
        if searching { return live.filter(matches) }
        switch location { case .all: return live; case .folder(let f): return live.filter { $0.folder == f }; case .deleted: return trashed }
    }
    var title: String {
        switch location { case .all: return "All Notes"; case .folder(let f): return folderName(f); case .deleted: return "Recently Deleted" }
    }
    var note: Note? { notes.first { $0.id == selected } }
    var shown: String { draft ?? note?.body ?? "" }
    var canDeleteShownFolder: Bool { if case .folder(let f) = location { return f != first?.id } else { return false } }

    // Leaving a note: a blank one is deleted for good, never kept in Recently Deleted.
    /// A save that fails keeps the note open with its text: leaving is refused until it saves or the person copes with it.
    @discardableResult func leave() -> Bool {
        guard let n = note else { selected = nil; draft = nil; return true }
        if n.deleted == nil, isBlank(shown) { notes.removeAll { $0.id == n.id } }
        else if draft != nil, !save() { return false }
        selected = nil; draft = nil; banner = nil; return true
    }
    func choose(_ id: Int) { if selected != id { guard leave() else { return } }; selected = id; column = .detail; sidebarOverlay = false }
    func show(_ w: Where) { guard leave() else { return }; location = w; query = ""; column = .content; sidebarOverlay = false; normalize() }
    func back(to c: Col) { if leave() { column = c } }
    func normalize() { if case .folder(let f) = location, !folders.contains(where: { $0.id == f }) { location = .all } }

    func newNote() {
        guard location != .deleted, leave() else { return }
        query = ""
        var f = first?.id ?? 1; if case .folder(let id) = location { f = id }
        nextId += 1; notes.append(Note(id: nextId, folder: f, body: "", edited: now)); selected = nextId; draft = nil; column = .detail
    }
    func type(_ text: String) { guard note?.deleted == nil else { return }; draft = String(text.prefix(Limits.body)) }
    /// The save: writes the draft, and moves the edited time only when the text changed. A failed save keeps the draft.
    @discardableResult func save() -> Bool {
        guard let d = draft, let i = notes.firstIndex(where: { $0.id == selected }) else { return true }
        if failNextSave { failNextSave = false; banner = "Your note couldn’t be saved. The text is still here."; return false }
        if d != notes[i].body { notes[i].body = d; notes[i].edited = now }
        draft = nil; banner = nil; return true
    }
    func togglePin() { guard let i = notes.firstIndex(where: { $0.id == selected }), notes[i].deleted == nil else { return }; notes[i].pinned.toggle() }
    func move(to f: Int) { guard let i = notes.firstIndex(where: { $0.id == selected }), notes[i].deleted == nil else { return }; notes[i].folder = f; menu = nil; toast = "Moved to \(folderName(f))" }
    func trash() {
        guard let n = note else { return }
        if isBlank(shown) { notes.removeAll { $0.id == n.id } }
        else {
            guard save() else { return }
            if let i = notes.firstIndex(where: { $0.id == n.id }) { undoNote = notes[i]; notes[i].deleted = now; notes[i].pinned = false; toast = "Note deleted" }
        }
        selected = nil; draft = nil; column = .content
    }
    func recover() {
        guard let i = notes.firstIndex(where: { $0.id == selected }), notes[i].deleted != nil else { return }
        notes[i].deleted = nil; if !folders.contains(where: { $0.id == notes[i].folder }), let f = first { notes[i].folder = f.id }
        toast = "Recovered to \(folderName(notes[i].folder))"; selected = nil; column = .content
    }
    /// Undo the last delete: the note returns as it was, pinned or not.
    func undo() { if let u = undoNote, let i = notes.firstIndex(where: { $0.id == u.id }) { notes[i] = u; undoNote = nil; toast = nil; location = .all; query = ""; selected = u.id; column = .detail } }
    /// A reload after an agent changed notes: what the person typed and has not saved is kept.
    func reload(_ fresh: [Note]) { notes = fresh }
    func purge(_ id: Int) { if let n = notes.first(where: { $0.id == id }), n.deleted != nil { notes.removeAll { $0.id == id } }; selected = nil; alert = nil; column = .content }
    func sweep() { notes.removeAll { n in n.deleted.map { dayGap($0, now: now) > Limits.keepDays } ?? false } }

    func addFolder(_ raw: String) -> Bool {
        let n = raw.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty, checkFolder(n, others: folders.map(\.name)) == nil else { return false }
        nextId += 1; folders.append(Folder(id: nextId, name: n)); sheet = nil; show(.folder(nextId)); return true
    }
    func deleteFolder(_ id: Int) {
        guard id != first?.id, folders.contains(where: { $0.id == id }), leave() else { return }
        for i in notes.indices where notes[i].folder == id && notes[i].deleted == nil { notes[i].deleted = now; notes[i].pinned = false }
        notes.removeAll { $0.folder == id && $0.deleted != nil && isBlank($0.body) }
        folders.removeAll { $0.id == id }; alert = nil; normalize(); column = .content
    }

    // The agent's four operations (designs/001-agent-notes.md)
    func folderId(_ name: String) -> Int? { folders.first { $0.name.lowercased() == name.trimmingCharacters(in: .whitespaces).lowercased() }?.id }
    func agentList(folder: String? = nil, search: String? = nil) -> Result<[AgentNote], AgentError> {
        var out = live
        if let f = folder { guard let id = folderId(f) else { return .failure(AgentError(message: "There is no folder called “\(f)”.")) }; out = out.filter { $0.folder == id } }
        if let s = search?.trimmingCharacters(in: .whitespaces), !s.isEmpty {
            if s.count > Limits.search { return .failure(AgentError(message: "Search for \(Limits.search) characters or fewer.")) }
            out = out.filter { matchesWords($0.body, s) }
        }
        return .success(out.sorted { $0.edited > $1.edited }.map { AgentNote(id: $0.id, title: noteTitle(of: $0.body), preview: notePreview(of: $0.body), folder: folderName($0.folder), pinned: $0.pinned, edited: $0.edited) })
    }
    func agentRead(_ id: Int) -> Result<Note, AgentError> {
        if let n = live.first(where: { $0.id == id }) { return .success(n) }
        return .failure(AgentError(message: "There is no such note."))
    }
    func agentCreate(body: String, folder: String? = nil) -> Result<(id: Int, folder: String), AgentError> {
        var f = first?.id ?? 1
        if let name = folder { guard let id = folderId(name) else { return .failure(AgentError(message: "There is no folder called “\(name)”.")) }; f = id }
        if isBlank(body) { return .failure(AgentError(message: "A note needs some text.")) }
        if body.count > Limits.body { return .failure(AgentError(message: "A note holds 20,000 characters at most.")) }
        nextId += 1; notes.append(Note(id: nextId, folder: f, body: body, edited: now)); return .success((nextId, folderName(f)))
    }
    func agentAppend(_ id: Int, text: String) -> Result<(id: Int, title: String), AgentError> {
        guard let i = notes.firstIndex(where: { $0.id == id }) else { return .failure(AgentError(message: "There is no such note.")) }
        if notes[i].deleted != nil { return .failure(AgentError(message: "A deleted note cannot be changed: recover it first.")) }
        if isBlank(text) { return .failure(AgentError(message: "There is nothing to add.")) }
        let b = notes[i].body, joined = b + (b.hasSuffix("\n") || b.isEmpty ? "" : "\n") + text
        if joined.count > Limits.body { return .failure(AgentError(message: "A note holds 20,000 characters at most.")) }
        notes[i].body = joined; notes[i].edited = now
        return .success((id, noteTitle(of: joined)))
    }

    /// The long-content fixture: the folder with the 60-character name and its two notes.
    func addLongContent() {
        guard !folders.contains(where: { $0.id == 4 }) else { return }
        folders.append(Folder(id: 4, name: longFolderName)); notes.append(contentsOf: longNotes)
    }

    func apply(script: String) {
        for t in script.split(separator: ",").map(String.init) {
            let k = t.split(separator: ":", maxSplits: 1).first.map(String.init) ?? t
            let v = t.contains(":") ? String(t[t.index(after: t.firstIndex(of: ":")!)...]) : ""
            switch k {
            case "empty": notes = []; selected = nil
            case "loadfail": loadFailed = true
            case "view": location = v == "all" ? .all : v == "deleted" ? .deleted : (folders.first { $0.name == v }.map { .folder($0.id) } ?? .all); column = .content
            case "select": selected = Int(v); column = .detail
            case "col": column = v == "sidebar" ? .sidebar : v == "content" ? .content : .detail
            case "search": query = v; column = .content
            case "sidebar": sidebarOverlay = true
            case "newnote": newNote()
            case "failed": if selected != nil { draft = shown + "\nAnd one more line I was typing"; failNextSave = true; _ = save() }
            case "menu": menu = .move
            case "toast": if v == "deleted" { choose(2); trash() }
            case "alert":
                if v == "deletefolder", case .folder(let f) = location { alert = .deleteFolder(f) }
                if v == "forever", let s = selected { alert = .deleteForever(s) }
            case "newfolder": sheet = ""
            case "newfolder-error": sheet = "recipes"
            case "newfolder-long": sheet = longNewFolderName
            case "longcontent": addLongContent(); selected = 11; column = .detail
            default: break
            }
        }
    }
}


// MARK: - App

extension Where: Hashable {}

@main struct NotesApp: App {
    @StateObject private var model = Model()
    var body: some Scene {
        WindowGroup {
            Root(m: model)
                .tint(Color(red: 0, green: 0.4, blue: 0.8))
                .task {
                    let args = CommandLine.arguments
                    if let i = args.firstIndex(of: "--keys"), args.indices.contains(i + 1) { model.apply(script: args[i + 1]) }
                }
        }
    }
}

struct Root: View {
    @ObservedObject var m: Model
    @State private var visibility: NavigationSplitViewVisibility = .all
    @State private var compact: NavigationSplitViewColumn = .sidebar
    @State private var folderName = ""
    @FocusState private var nameFocused: Bool

    var body: some View {
        split
            .onChange(of: m.column) { _, c in compact = Self.nav(c) }
            .onChange(of: compact) { _, c in m.column = Self.col(c) }
            .onChange(of: m.sheet) { _, s in if let s { folderName = s } }
            .task { compact = Self.nav(m.column) }
            .overlay(alignment: .bottom) { Toast(m: m) }
            .sheet(isPresented: sheetShown) { NewFolderSheet(m: m, name: $folderName) }
            .alert(alertTitle, isPresented: alertShown) {
                Button("Delete", role: .destructive, action: confirmAlert)
                Button("Cancel", role: .cancel) { m.alert = nil }
            } message: { Text(alertMessage) }
    }

    private var split: some View {
        NavigationSplitView(columnVisibility: $visibility, preferredCompactColumn: $compact) {
            FolderList(m: m)
        } content: {
            NoteList(m: m)
        } detail: {
            NoteDetail(m: m)
        }
        .navigationSplitViewStyle(.balanced)
    }
    static func nav(_ c: Col) -> NavigationSplitViewColumn { switch c { case .sidebar: return .sidebar; case .content: return .content; case .detail: return .detail } }
    static func col(_ c: NavigationSplitViewColumn) -> Col { if c == .sidebar { return .sidebar }; if c == .content { return .content }; return .detail }

    private var sheetShown: Binding<Bool> { Binding(get: { m.sheet != nil }, set: { if !$0 { m.sheet = nil } }) }
    private var alertShown: Binding<Bool> { Binding(get: { m.alert != nil }, set: { if !$0 { m.alert = nil } }) }
    private func confirmAlert() {
        switch m.alert { case .deleteFolder(let f): m.deleteFolder(f); case .deleteForever(let n): m.purge(n); case nil: break }
    }

    private var alertTitle: String {
        switch m.alert { case .deleteFolder(let f): return "Delete “\(m.folderName(f))”?"; case .deleteForever: return "Delete This Note Forever?"; case nil: return "" }
    }
    private var alertMessage: String {
        switch m.alert {
        case .deleteFolder(let f):
            let n = m.live.filter { $0.folder == f }.count
            return n == 0 ? "The folder is empty." : "Its \(n) note\(n == 1 ? "" : "s") go to Recently Deleted for \(Limits.keepDays) days."
        case .deleteForever: return "It cannot be brought back."
        case nil: return ""
        }
    }
}

// MARK: - Folders (sidebar)

struct FolderList: View {
    @ObservedObject var m: Model
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var selection: Binding<Where?> {
        // On a phone the sidebar is a screen of its own: with a selection set, the stack would push past it.
        Binding(get: { sizeClass == .compact && m.column == .sidebar ? nil : m.location }, set: { if let w = $0 { m.show(w) } })
    }
    var body: some View {
        List(selection: selection) {
            Section {
                Label { Text("All Notes") } icon: { Image(systemName: "note.text") }.badge(m.count(.all)).tag(Where.all)
            }
            Section("Folders") {
                ForEach(m.folders) { f in
                    Label { Text(f.name).lineLimit(1) } icon: { Image(systemName: "folder") }.badge(m.count(.folder(f.id))).tag(Where.folder(f.id))
                        .contextMenu { if f.id != m.first?.id { Button("Delete Folder", systemImage: "trash", role: .destructive) { m.alert = .deleteFolder(f.id) } } }
                }
            }
            Section {
                Label { Text("Recently Deleted") } icon: { Image(systemName: "trash") }.badge(m.count(.deleted)).tag(Where.deleted)
            }
        }
        .navigationTitle("Folders")
        .toolbar {
            ToolbarItem(placement: .bottomBar) { Button("New Folder", systemImage: "folder.badge.plus") { m.sheet = "" } }
        }
    }
}

// MARK: - Notes (content)

struct NoteList: View {
    @ObservedObject var m: Model
    var body: some View {
        Group {
            if m.loadFailed {
                ContentUnavailableView { Label("Notes Didn’t Load", systemImage: "exclamationmark.triangle") } description: {
                    Text("Notes couldn’t be reached. Check your connection, then try again.")
                } actions: { Button("Try Again") { m.loadFailed = false } }
            } else if m.visible.isEmpty {
                if m.searching { ContentUnavailableView.search(text: m.query) }
                else { ContentUnavailableView(emptyTitle, systemImage: m.location == .deleted ? "trash" : "note.text", description: Text(emptyMessage)) }
            } else {
                List(selection: Binding<Int?>(get: { m.selected }, set: { if let id = $0 { m.choose(id) } })) {
                    if m.searching { Text("Results from all folders").font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear).listRowSeparator(.hidden) }
                    ForEach(grouped(m.visible), id: \.heading) { g in
                        Section {
                            ForEach(g.notes) { n in row(n) }
                        } header: {
                            Label(g.heading, systemImage: g.heading == "Pinned" ? "pin.fill" : "").labelStyle(HeadingStyle(pinned: g.heading == "Pinned")).foregroundStyle(Color.primary)
                        }
                    }
                    if m.location == .deleted {
                        Text("Deleted notes are removed after \(Limits.keepDays) days.").font(.footnote).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity).listRowBackground(Color.clear).listRowSeparator(.hidden)
                    }
                }
            }
        }
        .navigationTitle(m.title)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: Binding(get: { m.query }, set: { m.query = $0 }), prompt: "Search")
        .toolbar {
            if !m.loadFailed {
                if m.canDeleteShownFolder {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu("More", systemImage: "ellipsis") {
                            Button("Delete Folder", systemImage: "trash", role: .destructive) { if case .folder(let f) = m.location { m.alert = .deleteFolder(f) } }
                        }
                    }
                }
                if m.location != .deleted { ToolbarItem(placement: .topBarTrailing) { Button("New Note", systemImage: "square.and.pencil") { m.newNote() } } }
            }
        }
    }
    private func row(_ n: Note) -> some View {
        let showFolder: Bool = m.location == .all || m.searching
        return NoteRow(n: n, showFolder: showFolder, folder: m.folderName(n.folder)).tag(n.id)
    }
    private var emptyTitle: String { m.location == .deleted ? "No Deleted Notes" : "No Notes" }
    private var emptyMessage: String {
        switch m.location { case .deleted: "Notes you delete are kept here for \(Limits.keepDays) days."; case .folder: "Start one with the pencil above."; case .all: "Notes you write appear here." }
    }
}

struct HeadingStyle: LabelStyle {
    var pinned: Bool
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) { if pinned { configuration.icon.font(.footnote) }; configuration.title }
            .font(.title3.bold()).foregroundStyle(.primary).textCase(nil)
    }
}

struct NoteRow: View {
    var n: Note, showFolder: Bool, folder: String
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(noteTitle(of: n.body)).font(.headline).lineLimit(1)
            HStack(spacing: 8) {
                Text(rowTime(n.edited)).layoutPriority(1).lineLimit(1)
                Text(notePreview(of: n.body)).foregroundStyle(.secondary).lineLimit(1)
            }.font(.subheadline)
            if showFolder { Label(folder, systemImage: "folder").font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Note (detail)

struct NoteDetail: View {
    @ObservedObject var m: Model
    @FocusState private var focused: Bool
    var body: some View {
        Group {
            if let n = m.note {
                ScrollView {
                    VStack(spacing: 12) {
                        if let d = n.deleted { Text("Deleted " + fmt("d MMMM yyyy", d) + " at " + fmt("HH:mm", d)).font(.footnote).foregroundStyle(.secondary) }
                        else { Text(editedLine(n.edited)).font(.footnote).foregroundStyle(.secondary) }
                        if let b = m.banner {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.red)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(b).font(.subheadline)
                                    Button("Try Saving Again") { _ = m.save() }.font(.subheadline)
                                }
                                Spacer(minLength: 0)
                            }.padding(14).glassEffect(.regular, in: .rect(cornerRadius: 20))
                        }
                        Group {
                            if n.deleted != nil { Text(n.body).textSelection(.enabled) }
                            else {
                                TextEditor(text: Binding(get: { m.shown }, set: { m.type($0) }))
                                    .scrollDisabled(true).focused($focused).frame(minHeight: 400).scrollContentBackground(.hidden)
                                    .padding(.horizontal, -5)
                            }
                        }
                        .font(.body).frame(maxWidth: 640, alignment: .leading).frame(maxWidth: .infinity)
                        if let l = limitNote(m.shown.count), n.deleted == nil { Text(l).font(.footnote).foregroundStyle(.secondary) }
                    }.padding(.horizontal, 20).padding(.top, 8)
                }
                .scrollDismissesKeyboard(.interactively)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { toolbar(n) }
                .task(id: n.id) { if n.deleted == nil, n.body.isEmpty { focused = true } }
                .onChange(of: m.draft) { _, d in
                    guard d != nil else { return }
                    let id = m.selected, text = d
                    Task { try? await Task.sleep(for: .seconds(1)); if m.selected == id, m.draft == text { _ = m.save() } }
                }
            } else {
                ContentUnavailableView("No Note Selected", systemImage: "note.text", description: Text("Pick a note, or start one."))
            }
        }
    }

    @ToolbarContentBuilder func toolbar(_ n: Note) -> some ToolbarContent {
        if n.deleted != nil {
            ToolbarItem(placement: .topBarTrailing) { Button("Recover", systemImage: "arrow.uturn.backward") { m.recover() } }
            ToolbarItem(placement: .topBarTrailing) { Button("Delete Forever", systemImage: "trash", role: .destructive) { m.alert = .deleteForever(n.id) } }
        } else {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Move to Folder", systemImage: "folder") { m.menu = m.menu == nil ? .move : nil }
                    .popover(isPresented: Binding(get: { m.menu != nil }, set: { if !$0 { m.menu = nil } })) { MovePicker(m: m, current: n.folder) }
            }
            ToolbarItem(placement: .topBarTrailing) { Button(n.pinned ? "Unpin Note" : "Pin Note", systemImage: n.pinned ? "pin.slash" : "pin") { m.togglePin() } }
            ToolbarItem(placement: .topBarTrailing) { Button("Delete Note", systemImage: "trash") { m.trash() } }
        }
    }
}

struct MovePicker: View {
    @ObservedObject var m: Model
    var current: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(m.folders) { f in
                Button { m.move(to: f.id) } label: {
                    HStack { Text(f.name).lineLimit(1); Spacer(minLength: 24); if f.id == current { Image(systemName: "checkmark") } }
                        .padding(.horizontal, 20).frame(minHeight: 48).contentShape(Rectangle())
                }.buttonStyle(.plain)
                if f.id != m.folders.last?.id { Divider().padding(.leading, 20) }
            }
        }
        .frame(minWidth: 240).padding(.vertical, 6)
        .presentationCompactAdaptation(.popover)
    }
}

// MARK: - Toast, sheet

struct Toast: View {
    @ObservedObject var m: Model
    var body: some View {
        if let t = m.toast {
            HStack(spacing: 14) {
                Text(t).font(.subheadline)
                if t == "Note deleted" { Button("Undo") { m.undo() }.font(.subheadline.bold()) }
            }
            .padding(.horizontal, 20).padding(.vertical, 12).glassEffect(.regular, in: .capsule)
            .padding(.bottom, 24).transition(.move(edge: .bottom).combined(with: .opacity))
            .task(id: t) { try? await Task.sleep(for: .seconds(5)); withAnimation { if m.toast == t { m.toast = nil } } }
        }
    }
}

struct NewFolderSheet: View {
    @ObservedObject var m: Model
    @Binding var name: String
    @FocusState private var focus: Bool
    var body: some View {
        let others = m.folders.map(\.name), err = checkFolder(name, others: others)
        let canAdd = !name.trimmingCharacters(in: .whitespaces).isEmpty && err == nil
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Name") {
                        TextField("", text: $name).multilineTextAlignment(.leading).focused($focus).submitLabel(.done)
                            .foregroundStyle(err == nil ? Color.primary : Color.red).lineLimit(1)
                    }
                } footer: { Text(err ?? "Folders keep related notes together.").foregroundStyle(err == nil ? Color.secondary : Color.red) }
            }
            .navigationTitle("New Folder").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", role: .cancel) { m.sheet = nil } }
                ToolbarItem(placement: .confirmationAction) { Button("Add", role: .confirm) { _ = m.addFolder(name) }.disabled(!canAdd) }
            }
        }
        .presentationDetents([.height(300)]).onAppear { focus = true }
    }
}
