import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import javax.imageio.ImageIO;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;

// Run from the repository root with JDK 17+: java tools/GenerateWidgetPreviews.java
// Android's two picker attributes use the same artwork. The samples here are never app data.
final class GenerateWidgetPreviews {
    private static final Path SOURCES = Path.of("app", "src");
    private static final int WIDTH = 430;
    private static final int HEIGHT = 234;
    private static final int SCALE = 2;

    private final Graphics2D graphics;
    private final Map<String, String> palette;

    private GenerateWidgetPreviews(Graphics2D graphics, Map<String, String> palette) {
        this.graphics = graphics;
        this.palette = palette;
    }

    public static void main(String[] args) throws Exception {
        for (boolean debug : new boolean[] {false, true}) {
            for (boolean dark : new boolean[] {false, true}) {
                Map<String, String> palette = new HashMap<>();
                loadColors(palette, "main/res/values/widget.xml");
                if (dark) loadColors(palette, "main/res/values-night/widget.xml");
                if (debug) loadColors(palette, "debug/res/values/branding.xml");
                if (debug && dark) loadColors(palette, "debug/res/values-night/branding.xml");

                Path resources = SOURCES.resolve(debug ? "debug" : "main").resolve("res");
                Path images = resources.resolve(dark ? "drawable-night-nodpi" : "drawable-nodpi");
                Files.createDirectories(images);
                render(images, "quick_expense", palette, GenerateWidgetPreviews::quickExpense);
                render(images, "budget_tracker", palette, GenerateWidgetPreviews::budget);
                render(images, "today_overview", palette, GenerateWidgetPreviews::today);
                render(images, "upcoming_schedule", palette, GenerateWidgetPreviews::schedule);
            }
        }
    }

    private static void loadColors(Map<String, String> palette, String name) throws Exception {
        var parser = DocumentBuilderFactory.newInstance();
        parser.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        var colors = parser.newDocumentBuilder()
            .parse(SOURCES.resolve(name).toFile()).getElementsByTagName("color");
        for (int i = 0; i < colors.getLength(); i++) {
            var color = (Element) colors.item(i);
            palette.put(color.getAttribute("name"), color.getTextContent().trim());
        }
    }

    private static void render(
        Path directory,
        String name,
        Map<String, String> palette,
        java.util.function.Consumer<GenerateWidgetPreviews> content
    ) throws Exception {
        var image = new BufferedImage(WIDTH * SCALE, HEIGHT * SCALE, BufferedImage.TYPE_INT_ARGB);
        var graphics = image.createGraphics();
        try {
            graphics.scale(SCALE, SCALE);
            graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            graphics.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            var preview = new GenerateWidgetPreviews(graphics, palette);
            preview.fill("widget_surface", 0, 0, WIDTH, HEIGHT, 18);
            preview.stroke("widget_border", 1, 1, WIDTH - 2, HEIGHT - 2, 17);
            content.accept(preview);
        } finally {
            graphics.dispose();
        }
        ImageIO.write(image, "png", directory.resolve(name + "_preview_image.png").toFile());
    }

    private void title(String value, int x, int baseline) {
        fill("widget_accent", x, baseline - 8, 6, 6, 3);
        text(value, x + 12, baseline, 13, true, "widget_text");
    }

    private void quickExpense() {
        title("Quick Expense", 16, 36);
        text("Edit", 386, 36, 12, true, "widget_muted");
        String[] names = {"Transit", "Lunch", "Coffee"};
        String[] amounts = {"Rp25.000", "Rp48.000", "Rp18.000"};
        for (int i = 0; i < names.length; i++) {
            int x = 12 + (i % 2) * 207;
            int y = 58 + (i / 2) * 86;
            fill("widget_panel", x, y, 199, 78, 10);
            stroke("widget_border", x, y, 199, 78, 10);
            text(names[i], x + 12, y + 30, 12, false, "widget_muted");
            text(amounts[i], x + 12, y + 56, 20, true, "widget_text");
        }
        fill("widget_action_surface", 219, 144, 199, 78, 10);
        for (int row = 0; row < 3; row++) {
            for (int column = 0; column < 3; column++) {
                fill("widget_on_action", 234 + column * 4, 178 + row * 4, 2, 2, 0);
            }
        }
        text("Custom Amount", 253, 188, 14, true, "widget_on_action");
    }

    private void budget() {
        title("Monthly budget", 16, 33);
        text("1 – 30 Nov", 16, 52, 12, false, "widget_muted");
        text("Rp1.250.000", 16, 118, 32, true, "widget_text");
        text("Remaining", 16, 140, 12, false, "dashboard_positive");
        fill("widget_progress_track", 16, 162, 398, 8, 4);
        fill("widget_accent", 16, 162, 232, 8, 4);
        text("Spent", 16, 196, 12, false, "widget_muted");
        text("Rp1.750.000", 16, 216, 16, true, "widget_text");
        text("Limit", 221, 196, 12, false, "widget_muted");
        text("Rp3.000.000", 221, 216, 16, true, "widget_text");
    }

    private void today() {
        text("19", 16, 62, 44, true, "widget_text");
        title("Thursday", 86, 40);
        text("Nov 2026", 86, 58, 12, false, "widget_muted");
        text("Event · Today · 14:00", 16, 112, 12, false, "widget_muted");
        text("Design review", 16, 141, 22, true, "widget_text");
        fill("widget_border", 16, 164, 398, 1, 0);
        text("Monthly budget", 16, 192, 12, false, "widget_muted");
        text("Rp1.250.000 left", 16, 212, 14, true, "dashboard_positive");
    }

    private void schedule() {
        title("Upcoming", 16, 33);
        fill("widget_action_surface", 384, 14, 30, 30, 8);
        fill("widget_on_action", 398, 22, 2, 14, 0);
        fill("widget_on_action", 392, 28, 14, 2, 0);
        text("Today", 16, 78, 15, true, "widget_text");
        text("14:00", 16, 96, 12, true, "widget_accent");
        fill("widget_accent", 116, 56, 2, 48, 0);
        text("Design review", 128, 77, 17, true, "widget_text");
        text("Event", 128, 97, 12, false, "widget_accent");
        fill("widget_border", 16, 126, 398, 1, 0);
        text("Tomorrow", 16, 168, 15, true, "widget_text");
        fill("dashboard_positive", 116, 149, 2, 48, 0);
        text("Music subscription", 128, 166, 17, true, "widget_text");
        text("Renewal · Forecast", 128, 185, 12, false, "dashboard_positive");
        text("IDR · Rp59.000", 128, 203, 12, true, "dashboard_positive");
    }

    private Color color(String name) {
        String value = palette.get(name);
        while (value.startsWith("@color/")) value = palette.get(value.substring(7));
        return Color.decode(value);
    }

    private void text(String value, int x, int baseline, int size, boolean bold, String color) {
        graphics.setColor(color(color));
        graphics.setFont(new Font(Font.SANS_SERIF, bold ? Font.BOLD : Font.PLAIN, size));
        graphics.drawString(value, x, baseline);
    }

    private void fill(String color, int x, int y, int width, int height, int radius) {
        graphics.setColor(color(color));
        graphics.fillRoundRect(x, y, width, height, radius * 2, radius * 2);
    }

    private void stroke(String color, int x, int y, int width, int height, int radius) {
        graphics.setColor(color(color));
        graphics.setStroke(new BasicStroke(1f));
        graphics.drawRoundRect(x, y, width, height, radius * 2, radius * 2);
    }
}
