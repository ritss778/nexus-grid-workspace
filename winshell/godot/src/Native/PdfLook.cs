// One page of a PDF as a picture, drawn by Windows itself (no PDF program has to be installed). Only for quick look.
using Godot;

namespace Nexus.Shell.Native;

public static class PdfLook
{
#if WINDOWS
    public static async Task<(Image? page, int pages)> Page(string path, int n, uint width)
    {
        try
        {
            var f = await Windows.Storage.StorageFile.GetFileFromPathAsync(path); var d = await Windows.Data.Pdf.PdfDocument.LoadFromFileAsync(f); int all = (int)d.PageCount; if (all == 0) return (null, 0); using var p = d.GetPage((uint)Math.Clamp(n, 0, all - 1)); using var s = new Windows.Storage.Streams.InMemoryRandomAccessStream();
            await p.RenderToStreamAsync(s, new Windows.Data.Pdf.PdfPageRenderOptions { DestinationWidth = width }); s.Seek(0); var b = new byte[s.Size]; using var r = new Windows.Storage.Streams.DataReader(s); await r.LoadAsync((uint)s.Size); r.ReadBytes(b); var i = new Image(); return i.LoadPngFromBuffer(b) == Error.Ok ? (i, all) : (null, all);
        }
        catch { return (null, 0); }
    }
#else
    public static Task<(Image? page, int pages)> Page(string path, int n, uint width) => Task.FromResult<(Image?, int)>((null, 0));
#endif
}
