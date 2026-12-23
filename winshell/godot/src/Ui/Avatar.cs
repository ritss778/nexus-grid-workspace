// A person's picture as on the web (components/Avatar.tsx + .av2): their photo, otherwise initials on a gradient tile
// whose hue comes from the name (same hash), with the soft coloured shadow and the 1 px light top edge.
using System.Collections.Generic;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Godot;

namespace Nexus.Shell.Ui;

public static class Avatar
{
    static readonly Dictionary<string, Texture2D?> Photos = new();

    public static Control Make(string name, string? username, string? photo, int size, bool round = false)
    {
        var root = new Control { CustomMinimumSize = new Vector2(size, size), MouseFilter = Control.MouseFilterEnum.Ignore, SizeFlagsVertical = Control.SizeFlags.ShrinkCenter };
        int h = Tokens.Hue(string.IsNullOrEmpty(name) ? "?" : name);
        float radius = round ? size / 2f : size * 0.3f;
        // box-shadow: 0 8px 22px -12px hsl(h 85% 50% / .9)
        var glow = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore };
        var gs = new StyleBoxFlat { BgColor = new Color(0, 0, 0, 0), ShadowColor = Tokens.Hsl(h, 0.85, 0.5, 0.9f * 0.55f), ShadowSize = 9, ShadowOffset = new Vector2(0, 8) };
        gs.SetCornerRadiusAll((int)radius);
        gs.ExpandMarginLeft = gs.ExpandMarginRight = gs.ExpandMarginTop = gs.ExpandMarginBottom = -size * 0.22f;
        glow.AddThemeStyleboxOverride("panel", gs);
        glow.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
        root.AddChild(glow);
        var tile = new GradTile(Tokens.Hsl(h, 0.78, 0.58), Tokens.Hsl(h + 38, 0.74, 0.42), radius, 145, 0.35f);
        tile.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
        root.AddChild(tile);
        var lbl = K.Text(Tokens.Initials(name), Mathf.Round(size * 0.36f), Colors.White, 750);
        lbl.LabelSettings.ShadowColor = new Color(0, 0, 0, 0.25f); lbl.LabelSettings.ShadowOffset = new Vector2(0, 1); lbl.LabelSettings.ShadowSize = 2;
        lbl.HorizontalAlignment = HorizontalAlignment.Center;
        lbl.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
        root.AddChild(lbl);
        if (!string.IsNullOrEmpty(username) && !string.IsNullOrEmpty(photo)) _ = LoadPhoto(root, username!, photo!, radius, lbl, tile);
        return root;
    }

    static async Task LoadPhoto(Control root, string user, string ver, float radius, Control lbl, Control tile)
    {
        var key = user + "|" + ver;
        if (!Photos.TryGetValue(key, out var tex))
        {
            tex = null;
            var b = await Api.Bytes($"/people/{System.Uri.EscapeDataString(user)}/photo?v={System.Uri.EscapeDataString(ver)}");
            if (b != null)
            {
                var img = new Image();
                if (img.LoadJpgFromBuffer(b) == Error.Ok || img.LoadPngFromBuffer(b) == Error.Ok || img.LoadWebpFromBuffer(b) == Error.Ok)
                    tex = ImageTexture.CreateFromImage(img);
            }
            Photos[key] = tex;
        }
        if (tex == null || !GodotObject.IsInstanceValid(root)) return;
        var pic = new TextureRect { Texture = tex, ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize, StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered, MouseFilter = Control.MouseFilterEnum.Ignore };
        pic.Material = RoundMask(radius, root.CustomMinimumSize);
        pic.SetAnchorsAndOffsetsPreset(Control.LayoutPreset.FullRect);
        lbl.Visible = false; tile.Visible = false;
        root.AddChild(pic);
    }

    static ShaderMaterial RoundMask(float r, Vector2 size)
    {
        var m = new ShaderMaterial { Shader = Mask };
        m.SetShaderParameter("radius", r); m.SetShaderParameter("size", size);
        return m;
    }
    static readonly Shader Mask = new() { Code = @"shader_type canvas_item;
uniform float radius = 8.0; uniform vec2 size = vec2(48.0);
float sd(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void fragment() { vec2 p = UV * size - size * 0.5; float d = sd(p, size * 0.5, radius); float aa = max(fwidth(d), 0.0001);
  vec4 c = texture(TEXTURE, UV); COLOR = vec4(c.rgb, c.a * (1.0 - smoothstep(-0.5 * aa, 0.5 * aa, d))); }" };
}
