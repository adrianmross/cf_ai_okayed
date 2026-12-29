import OkayedExchange
import OkayedExchangeUI
import Proof
import SwiftUI

let accent = Color(.sRGB, red: 0.208, green: 0.361, blue: 0.831)

/// The camera, and over it whatever the last seal came to.
struct ScanScreen: View {
  @Bindable var model: ScanModel
  @State private var settings = false
  @Environment(\.scenePhase) private var phase

  var body: some View {
    ZStack {
      Preview(camera: model.camera, overlay: model.overlay).ignoresSafeArea()
      if let trouble = model.trouble {
        Color.black.ignoresSafeArea()
        VStack(spacing: 16) {
          Text(trouble == .notAllowed ? "The camera isn’t allowed" : "There’s no camera here").font(.title3.weight(.semibold))
          if trouble == .notAllowed { Button("Open Settings") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) } }
        }
      }
      if let result = model.result {
        ResultScreen(result: result) { model.again() }.transition(.opacity).id(result.id)
      } else if let timed = model.timed {
        TimedScreen(timed: timed, again: { model.time(true) }, done: { model.time(false) })
      } else {
        controls
      }
    }
    .animation(.smooth(duration: 0.25), value: model.result?.id)
    .sheet(isPresented: $settings) { SettingsScreen(model: model) }
    .fullScreenCover(item: $model.meeting) { seal in
      ExchangeView(offers: model.held.map(\.offer)) {
        Exchange(bluetooth: .read(seal), name: Settings.name, hasMore: !model.held.isEmpty, check: model.check)
      } onDone: { arrived, _ in Task { await model.met(arrived) } }
      .task { await keepFresh() }
    }
    .fullScreenCover(item: $model.showing) { held in
      ExchangeView(offers: [model.held.first { $0.id == held.id } ?? held].map(\.offer)) {
        Exchange(bluetooth: .show((model.held.first { $0.id == held.id } ?? held).offer.give), name: Settings.name, check: model.check)
      } onDone: { arrived, _ in Task { await model.met(arrived) } }
      .task { await keepFresh() }
    }
    .onChange(of: model.showing?.id) { _, now in if now != nil { model.camera.rest() } }
    .onChange(of: phase, initial: true) { _, now in
      if now == .active { Task { await model.start(); await model.refreshHeld() } } else if now == .background { model.stop() }
    }
  }

  private func keepFresh() async {
    while !Task.isCancelled {
      await model.refreshHeld()
      try? await Task.sleep(for: .seconds(25))
    }
  }

  private var controls: some View {
    VStack(spacing: 14) {
      HStack(spacing: 10) {
        Menu {
          ForEach(model.held) { held in Button(held.title, systemImage: symbol(held.act)) { model.showing = held } }
        } label: { Round("checkmark.seal") }
        .accessibilityLabel("Show a seal")
        if model.canTap { Button { Task { await model.tap() } } label: { Round("wave.3.right") }.accessibilityLabel("Tap a card") }
        Spacer()
        Button { Task { await model.ask(model.asked == nil) } } label: {
          Label("Ask first", systemImage: model.asked == nil ? "questionmark.circle" : "checkmark.circle.fill")
            .font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(height: 44).background(.ultraThinMaterial, in: .capsule)
        }
        .accessibilityAddTraits(model.asked == nil ? [] : .isSelected)
        Button { settings = true } label: { Round("gearshape") }.accessibilityLabel("Settings")
      }
      .foregroundStyle(.white)
      if let asked = model.asked {
        VStack(spacing: 2) {
          Text("\(asked.code.prefix(4)) \(asked.code.suffix(4))").font(.system(.title, design: .monospaced).weight(.semibold))
          Text("Type this on the other screen").font(.subheadline).foregroundStyle(.white.opacity(0.8))
        }
        .shadow(radius: 6)
      }
      Spacer()
      if let hint = model.hint {
        Text(hint).font(.headline).padding(.horizontal, 18).frame(height: 44).background(.ultraThinMaterial, in: .capsule).transition(.opacity)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 8)
    .animation(.smooth(duration: 0.2), value: model.hint)
  }
}

private struct Round: View {
  let symbol: String
  init(_ symbol: String) { self.symbol = symbol }
  var body: some View { Image(systemName: symbol).font(.system(size: 18, weight: .medium)).frame(width: 44, height: 44).background(.ultraThinMaterial, in: .circle) }
}

/// Ten reads in a row and the middle one's time, counted as the web's page counts it: from the first picture the seal
/// was seen in to the one that finished it.
private struct TimedScreen: View {
  let timed: [Took]
  let again: () -> Void
  let done: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Spacer()
      let all = timed.map(\.sinceFound)
      Text(all.isEmpty ? "Point at the seal" : String(format: "%.2f s", all.sorted()[all.count / 2])).font(.largeTitle.weight(.semibold))
      Text(all.map { String(format: "%.2f", $0) }.joined(separator: "  ")).font(.subheadline)
      if let last = timed.last {
        Text(last.camera + String(format: ", %.0f ms a look", timed.map(\.each).reduce(0, +) / Double(timed.count))).font(.footnote).foregroundStyle(.white.opacity(0.7))
      }
      HStack {
        if timed.count == ScanModel.times { Button("Time ten more", action: again).buttonStyle(.borderedProminent).tint(accent) }
        Button("Done", action: done).buttonStyle(.bordered)
      }
    }
    .monospacedDigit()
    .foregroundStyle(.white)
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(20)
    .background(alignment: .bottom) { LinearGradient(colors: [.clear, .black.opacity(0.8)], startPoint: .top, endPoint: .bottom).frame(height: 280).ignoresSafeArea() }
  }
}

/// The seal's own lines run into the answer, and then it's said.
struct ResultScreen: View {
  let result: ScanModel.Result
  let again: () -> Void
  @State private var spoken = false

  var body: some View {
    ZStack(alignment: .bottom) {
      Color(.sRGB, red: 0.043, green: 0.047, blue: 0.063).ignoresSafeArea()
      SealCanvas(threads: result.threads, scene: result.scene)
      VStack(alignment: .leading, spacing: 18) {
        if spoken { words.transition(.opacity.combined(with: .offset(y: 8))) }
        Button(action: again) {
          Text("Scan another").font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 50).background(accent, in: .capsule).contentShape(.capsule)
        }
        .buttonStyle(.plain)
      }
      .padding(.horizontal, 20)
      .padding(.bottom, 12)
      .frame(maxWidth: 480)
    }
    .foregroundStyle(.white)
    .task {
      try? await Task.sleep(for: .seconds(max(0, result.lands.timeIntervalSinceNow) + Motion.forms * 0.8))
      withAnimation(.smooth(duration: 0.35)) { spoken = true }
    }
  }

  private var words: some View {
    let answer = result.answer
    return VStack(alignment: .leading, spacing: 14) {
      VStack(alignment: .leading, spacing: 2) {
        Text(answer.headline).font(.title2.weight(.semibold)).foregroundStyle(answer.verdict.colour)
        if let took = result.took { Text("Read in \(took.sinceFound, format: .number.precision(.fractionLength(1))) seconds").font(.footnote).foregroundStyle(.white.opacity(0.55)) }
      }
      if let act = answer.act {
        HStack(spacing: 12) {
          Image(systemName: symbol(act)).font(.system(size: 18, weight: .semibold)).frame(width: 40, height: 40).background(accent, in: .rect(cornerRadius: 12))
          VStack(alignment: .leading, spacing: 1) {
            Text(answer.title ?? act).fontWeight(.medium)
            if let place = answer.where { Text(place).font(.subheadline).foregroundStyle(.white.opacity(0.65)) }
          }
        }
        .accessibilityElement(children: .combine)
      }
      VStack(alignment: .leading, spacing: 8) {
        ForEach(answer.lines, id: \.self) { line in
          Label { Text(line.text) } icon: {
            Image(systemName: line.mark == .yes ? "checkmark" : line.mark == .no ? "xmark" : "minus")
              .fontWeight(.bold).foregroundStyle(line.mark == .yes ? Proof.Verdict.good.colour : line.mark == .no ? Proof.Verdict.bad.colour : .white.opacity(0.55))
          }
          .font(.subheadline)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

extension Proof.Verdict {
  var colour: Color {
    switch self {
    case .good: Color(.sRGB, red: 0.27, green: 0.75, blue: 0.51)
    case .bad: Color(.sRGB, red: 0.98, green: 0.41, blue: 0.40)
    case .old, .named: .white
    }
  }
}

func symbol(_ act: String) -> String {
  switch act {
  case "github.read": "book"
  case "github.pr.comment": "text.bubble"
  case "github.pr.merge": "arrow.triangle.merge"
  case "site.deploy": "paperplane"
  case "spend.money": "creditcard"
  default: "checkmark.shield"
  }
}

extension Held {
  var offer: Offer { Offer(id: id, title: title, detail: self.where, symbol: symbol(act), give: Give(rest: received.rest, status: received.status)) }
}

extension Handoff: @retroactive Identifiable {
  public var id: Data { hash }
}
