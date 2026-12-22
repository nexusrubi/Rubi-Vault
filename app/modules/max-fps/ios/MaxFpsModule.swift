import ExpoModulesCore
import QuartzCore
import UIKit

/// iPhones with ProMotion only go above 60 fps when something asks for it, and React Native's own animations don't.
/// While active, this display link asks for the screen's top rate, and everything drawn on it follows.
public class MaxFpsModule: Module {
  private var link: CADisplayLink?

  public func definition() -> ModuleDefinition {
    Name("MaxFps")

    Function("setActive") { (active: Bool) in
      DispatchQueue.main.async { [weak self] in self?.set(active) }
    }

    OnDestroy {
      let link = self.link
      DispatchQueue.main.async { link?.invalidate() }
    }
  }

  private func set(_ active: Bool) {
    link?.invalidate()
    link = nil
    guard active else { return }
    let top = Float(UIScreen.main.maximumFramesPerSecond)
    guard top > 60 else { return }
    let next = CADisplayLink(target: Ticker(), selector: #selector(Ticker.tick))
    next.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: top, preferred: top)
    next.add(to: .main, forMode: .common)
    link = next
  }
}

private final class Ticker: NSObject {
  @objc func tick() {}
}
