// scripts/compare-capture/cgtool.swift
// Posts real OS-level input events so a throwaway Chromium receives a genuine
// user gesture (extension keyboard commands, activeTab grant). Needs the
// calling process to be trusted for Accessibility; otherwise events are dropped
// silently and `trusted` prints false.
//
// usage: cgtool trusted
//        cgtool move X Y
//        cgtool click X Y
//        cgtool key CODE [alt] [shift] [cmd] [ctrl]     (CODE = macOS virtual keycode)
//        cgtool paste            (print the clipboard string as UTF-8; exit 3 when empty)
//        cgtool copy             (read stdin as UTF-8, set it as the clipboard string)
// paste/copy exist because `pbpaste` re-encodes text that Chromium put on the
// clipboard through the process locale and replaces what it cannot represent
// with '?', which corrupted every captured Markdown file on 2026-09-15.
import Foundation
import CoreGraphics
import ApplicationServices
import AppKit

let args = CommandLine.arguments
func usage() -> Never {
  FileHandle.standardError.write("usage: cgtool trusted|move X Y|click X Y|key CODE [alt] [shift] [cmd] [ctrl]|paste|copy\n".data(using: .utf8)!)
  exit(2)
}
func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap); usleep(60_000) }
func point(_ i: Int) -> CGPoint {
  guard args.count > i + 1, let x = Double(args[i]), let y = Double(args[i + 1]) else { usage() }
  return CGPoint(x: x, y: y)
}
guard args.count >= 2 else { usage() }
switch args[1] {
case "trusted":
  print(AXIsProcessTrusted() ? "true" : "false")
case "paste":
  guard let str = NSPasteboard.general.string(forType: .string) else { exit(3) }
  FileHandle.standardOutput.write(str.data(using: .utf8)!)
case "copy":
  let data = FileHandle.standardInput.readDataToEndOfFile()
  guard let str = String(data: data, encoding: .utf8) else { usage() }
  NSPasteboard.general.clearContents()
  NSPasteboard.general.setString(str, forType: .string)
case "move":
  post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point(2), mouseButton: .left))
case "click":
  let p = point(2)
  post(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
  post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p, mouseButton: .left))
  post(CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left))
case "key":
  guard args.count >= 3, let raw = UInt16(args[2]) else { usage() }
  var flags: CGEventFlags = []
  for f in args.dropFirst(3) {
    switch f {
    case "alt": flags.insert(.maskAlternate)
    case "shift": flags.insert(.maskShift)
    case "cmd": flags.insert(.maskCommand)
    case "ctrl": flags.insert(.maskControl)
    default: usage()
    }
  }
  let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(raw), keyDown: true); down?.flags = flags; post(down)
  let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(raw), keyDown: false); up?.flags = flags; post(up)
default:
  usage()
}
