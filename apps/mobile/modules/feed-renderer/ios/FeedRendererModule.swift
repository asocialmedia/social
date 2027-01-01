import ExpoModulesCore
import UIKit

public final class FeedRendererModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FeedRenderer")
    View(FeedRendererView.self) {
      Prop("feedTravel") { (view, value: Double) in
        view.travel = CGFloat(value)
      }
      Prop("headerInset") { (view, value: Double) in
        view.inset = CGFloat(value)
      }
      Prop("moveTimeline") { (view, value: Bool) in
        view.moveTimeline = value
      }
      OnViewDidUpdateProps { view in
        view.compose()
      }
    }
  }
}

public final class FeedRendererView: ExpoView {
  var travel: CGFloat = 0
  var inset: CGFloat = 0
  var moveTimeline = false
  private let crop = CALayer()

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    crop.backgroundColor = UIColor.black.cgColor
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    compose()
  }

  public override func willRemoveSubview(_ child: UIView) {
    if child.layer.mask === crop { child.layer.mask = nil }
    child.isHidden = false
    child.transform = .identity
    super.willRemoveSubview(child)
  }

  func compose() {
    let layers = subviews
    guard let timeline = layers.first else { return }
    let target = travel < 0 ? 2 : 1
    let distance = layers.indices.contains(target) ? min(abs(travel), layers[target].bounds.height) : 0
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // UIScrollView already translates the timeline during a native bounce.
    timeline.transform = CGAffineTransform(translationX: 0, y: moveTimeline ? distance : 0)
    for (index, card) in layers.enumerated().dropFirst() {
      card.isHidden = index != target || distance == 0
      if card.isHidden && card.layer.mask === crop { card.layer.mask = nil }
    }
    if distance > 0 {
      let card = layers[target]
      crop.frame = CGRect(x: 0, y: card.bounds.height - distance, width: card.bounds.width, height: distance)
      card.layer.mask = crop
      card.transform = CGAffineTransform(translationX: 0, y: inset + distance)
    }
    CATransaction.commit()
  }
}
