import OkayedExchange
import OkayedExchangeUI
import Proof
import SwiftUI

struct SettingsScreen: View {
  let model: ScanModel
  @State private var camera = Settings.camera
  @State private var site = Settings.site
  @State private var name = Settings.name
  @State private var two = false
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Picker("Camera", selection: $camera) {
            Text("Sharper").tag(CameraMode.sharp)
            Text("Faster").tag(CameraMode.fast)
          }
          TextField("Your name", text: $name)
          TextField("Trial site", text: $site).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
        }
        Section {
          Button("Time ten reads") {
            dismiss()
            model.time(true)
          }
        }
        if let took = model.last {
          Section("Last read") {
            row("From first sight", String(format: "%.2f s", took.sinceFound))
            row("From starting to look", String(format: "%.2f s", took.sinceStart))
            row("New weaves", "\(took.weaves)")
            row("Pictures read", "\(took.read) of \(took.looks)")
            row("Each picture", String(format: "%.0f ms", took.each))
            row("Camera", took.camera)
          }
        }
        #if DEBUG
          if let held = model.held.first { Section { Button("Both phones on one screen") { two = true } }.fullScreenCover(isPresented: $two) { both(held) } }
        #endif
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
    .onDisappear {
      Settings.site = site
      Settings.name = name
      Settings.camera = camera
      Task { await model.start() }
    }
  }

  private func row(_ what: String, _ value: String) -> some View {
    LabeledContent(what) { Text(value).monospacedDigit() }
  }

  #if DEBUG
    private func both(_ held: Held) -> some View {
      ZStack(alignment: .topTrailing) {
        TwoPhones(mine: held.offer, theirs: model.held.last?.offer, check: model.check)
        Button("Close") { two = false }.padding().foregroundStyle(.white)
      }
    }
  #endif
}
