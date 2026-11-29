import UIKit
import WebKit

extension UIColor {
    /// A colour from a 0xRRGGBB integer.
    convenience init(rgb: Int) {
        self.init(red: CGFloat((rgb >> 16) & 0xFF) / 255,
                  green: CGFloat((rgb >> 8) & 0xFF) / 255,
                  blue: CGFloat(rgb & 0xFF) / 255,
                  alpha: 1)
    }
}

/// The colour behind the status bar and the home indicator follows the page's footer, as on
/// Android (`matchWebFooterColor` in `MainActivity`).
enum SystemBarColor {
    /// The site's page colour (`theme-color`), used until a page has been sampled.
    static let pageBackground = 0xF3F2E9

    /// Composites the footer (or the body) and its ancestors over the page colour on a 1×1
    /// canvas, so transparent footers and CSS colour mixes give the colour actually seen.
    /// Same script as the Android app.
    static let footerScript = """
        (() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 1;
            const ctx = canvas.getContext('2d');
            if (!ctx || !document.body) return null;
            const footer = document.getElementById('globalFooter');
            const layers = [];
            for (let element = footer || document.body; element; element = element.parentElement) {
                layers.unshift(element);
            }
            ctx.fillStyle = '#f3f2e9';
            ctx.fillRect(0, 0, 1, 1);
            for (const element of layers) {
                ctx.fillStyle = getComputedStyle(element).backgroundColor;
                ctx.fillRect(0, 0, 1, 1);
            }
            const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
            return (r << 16) | (g << 8) | b;
        })()
        """

    /// Reads the footer colour of the page in `webView` as 0xRRGGBB.
    static func sample(in webView: WKWebView, completion: @escaping (Int) -> Void) {
        webView.evaluateJavaScript(footerScript) { value, _ in
            guard let number = value as? NSNumber else { return }
            let rgb = number.intValue
            guard (0...0xFFFFFF).contains(rgb) else { return }
            completion(rgb)
        }
    }

    /// Dark status bar text on light colours, light text on dark ones. Same threshold as
    /// Android (`ColorUtils.calculateLuminance(color) > 0.179`).
    static func statusBarStyle(for rgb: Int) -> UIStatusBarStyle {
        luminance(of: rgb) > 0.179 ? .darkContent : .lightContent
    }

    /// Relative luminance of an sRGB colour, computed as Android's `ColorUtils` does.
    static func luminance(of rgb: Int) -> Double {
        func channel(_ value: Int) -> Double {
            let c = Double(value) / 255
            return c < 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel((rgb >> 16) & 0xFF)
            + 0.7152 * channel((rgb >> 8) & 0xFF)
            + 0.0722 * channel(rgb & 0xFF)
    }
}
