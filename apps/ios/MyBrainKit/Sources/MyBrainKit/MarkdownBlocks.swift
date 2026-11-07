import Foundation

// Block-level Markdown parsing for the Thinking Panel preview (the web renders the same subset in
// components/markdown/MarkdownPreview.tsx). Markdown is source text: raw HTML is shown as text,
// images are never fetched (only their alt text is shown) and only http(s)/mailto links are
// treated as links. Inline emphasis/code/links are left to `AttributedString(markdown:)`.

public enum MarkdownBlock: Equatable, Sendable {
  case heading(level: Int, text: String)
  case paragraph(String)
  case bullet(text: String, depth: Int)
  case ordered(number: Int, text: String, depth: Int)
  case task(checked: Bool, text: String, depth: Int)
  case quote(String)
  case code(language: String?, text: String)
  case table(header: [String], rows: [[String]])
  case image(alt: String)
  case rule
}

public enum MarkdownBlocks {
  public static func parse(_ body: String) -> [MarkdownBlock] {
    let lines = body.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    var blocks: [MarkdownBlock] = []
    var paragraph: [String] = []
    var index = 0

    func flushParagraph() {
      if !paragraph.isEmpty {
        blocks.append(.paragraph(paragraph.joined(separator: "\n")))
        paragraph.removeAll()
      }
    }

    while index < lines.count {
      let line = lines[index]
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      let depth = (line.prefix { $0 == " " }.count) / 2

      if trimmed.hasPrefix("```") {
        flushParagraph()
        let language = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
        var code: [String] = []
        index += 1
        while index < lines.count, !lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
          code.append(lines[index])
          index += 1
        }
        blocks.append(.code(language: language.isEmpty ? nil : language, text: code.joined(separator: "\n")))
        index += 1
        continue
      }
      if trimmed.isEmpty {
        flushParagraph()
        index += 1
        continue
      }
      if let heading = match(trimmed, #"^(#{1,6})\s+(.+)$"#) {
        flushParagraph()
        blocks.append(.heading(level: heading[1].count, text: heading[2]))
      } else if trimmed == "---" || trimmed == "***" || trimmed == "___" {
        flushParagraph()
        blocks.append(.rule)
      } else if let task = match(trimmed, #"^[-*+]\s+\[([ xX])\]\s+(.*)$"#) {
        flushParagraph()
        blocks.append(.task(checked: task[1] != " ", text: task[2], depth: depth))
      } else if let bullet = match(trimmed, #"^[-*+]\s+(.*)$"#) {
        flushParagraph()
        blocks.append(.bullet(text: bullet[1], depth: depth))
      } else if let ordered = match(trimmed, #"^(\d+)\.\s+(.*)$"#) {
        flushParagraph()
        blocks.append(.ordered(number: Int(ordered[1]) ?? 1, text: ordered[2], depth: depth))
      } else if trimmed.hasPrefix(">") {
        flushParagraph()
        var quote: [String] = []
        while index < lines.count, lines[index].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
          var text = lines[index].trimmingCharacters(in: .whitespaces).dropFirst()
          if text.hasPrefix(" ") { text = text.dropFirst() }
          quote.append(String(text))
          index += 1
        }
        blocks.append(.quote(quote.joined(separator: "\n")))
        continue
      } else if trimmed.hasPrefix("|"), index + 1 < lines.count, isTableSeparator(lines[index + 1]) {
        flushParagraph()
        let header = cells(trimmed)
        var rows: [[String]] = []
        index += 2
        while index < lines.count, lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
          rows.append(cells(lines[index].trimmingCharacters(in: .whitespaces)))
          index += 1
        }
        blocks.append(.table(header: header, rows: rows))
        continue
      } else if let image = match(trimmed, #"^!\[([^\]]*)\]\([^)]+\)$"#) {
        flushParagraph()
        blocks.append(.image(alt: image[1]))
      } else {
        paragraph.append(trimmed)
      }
      index += 1
    }
    flushParagraph()
    return blocks
  }

  /// Only these schemes become tappable links in the preview.
  public static func isAllowedLink(_ url: URL) -> Bool {
    ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "")
  }

  private static func isTableSeparator(_ line: String) -> Bool {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    guard trimmed.hasPrefix("|") else { return false }
    return cells(trimmed).allSatisfy { cell in !cell.isEmpty && cell.allSatisfy { $0 == "-" || $0 == ":" } }
  }

  private static func cells(_ line: String) -> [String] {
    var value = Substring(line)
    if value.hasPrefix("|") { value = value.dropFirst() }
    if value.hasSuffix("|") { value = value.dropLast() }
    return value.split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
  }

  private static func match(_ value: String, _ pattern: String) -> [String]? {
    guard let regex = try? NSRegularExpression(pattern: pattern),
          let result = regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) else { return nil }
    return (0..<result.numberOfRanges).map { group in
      Range(result.range(at: group), in: value).map { String(value[$0]) } ?? ""
    }
  }
}
