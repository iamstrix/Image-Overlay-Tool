import React, { useState, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Upload, Image as ImageIcon, X, Download, Layers, Loader2, Archive, Trash2, AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import JSZip from "jszip";
import { toast } from "@/hooks/use-toast";

interface BaseImage {
  id: string;
  file: File;
  previewUrl: string;
}

interface ProcessedImage {
  id: string;
  originalName: string;
  blob: Blob;
  previewUrl: string;
}

interface ProcessingError {
  message: string;
  stack?: string;
  context?: string;
}

export default function Home() {
  const [baseImages, setBaseImages] = useState<BaseImage[]>([]);
  const [overlay, setOverlay] = useState<{ file: File; previewUrl: string } | null>(null);
  const [processedImages, setProcessedImages] = useState<ProcessedImage[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingError, setProcessingError] = useState<ProcessingError | null>(null);
  const [errorExpanded, setErrorExpanded] = useState(true);

  const baseInputRef = useRef<HTMLInputElement>(null);
  const overlayInputRef = useRef<HTMLInputElement>(null);

  const handleBaseImagesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const newFiles = Array.from(e.target.files);
      const newBaseImages = newFiles.map(file => ({
        id: Math.random().toString(36).substring(2, 9),
        file,
        previewUrl: URL.createObjectURL(file)
      }));
      setBaseImages(prev => [...prev, ...newBaseImages]);
    }
    // Reset input so the same files can be selected again if needed
    if (baseInputRef.current) baseInputRef.current.value = "";
  };

  const removeBaseImage = (id: string) => {
    setBaseImages(prev => {
      const img = prev.find(p => p.id === id);
      if (img) URL.revokeObjectURL(img.previewUrl);
      return prev.filter(p => p.id !== id);
    });
  };

  const handleOverlayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      if (file.type !== "image/png") {
        toast({ title: "Invalid file type", description: "Overlay must be a PNG file.", variant: "destructive" });
        return;
      }
      if (overlay) URL.revokeObjectURL(overlay.previewUrl);
      setOverlay({
        file,
        previewUrl: URL.createObjectURL(file)
      });
    }
    if (overlayInputRef.current) overlayInputRef.current.value = "";
  };

  const removeOverlay = () => {
    if (overlay) {
      URL.revokeObjectURL(overlay.previewUrl);
      setOverlay(null);
    }
  };

  const loadImage = (src: string, label: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (_event) => {
        reject(new Error(`Failed to load ${label}. The file may be corrupt or an unsupported format.`));
      };
      img.src = src;
    });
  };

  const toError = (err: unknown, fallback: string): Error => {
    if (err instanceof Error) return err;
    if (typeof err === "string") return new Error(err);
    try {
      return new Error(JSON.stringify(err));
    } catch {
      return new Error(fallback);
    }
  };

  const processImages = async () => {
    if (baseImages.length === 0 || !overlay) return;

    setIsProcessing(true);
    setProcessedImages([]);
    setProcessingError(null);

    try {
      const overlayImg = await loadImage(overlay.previewUrl, `overlay PNG "${overlay.file.name}"`);
      if (overlayImg.width === 0 || overlayImg.height === 0) {
        throw new Error(`Overlay image "${overlay.file.name}" reported 0×0 dimensions — the file may be empty or corrupt.`);
      }

      const newProcessedImages: ProcessedImage[] = [];

      for (const base of baseImages) {
        let baseImg: HTMLImageElement;
        try {
          baseImg = await loadImage(base.previewUrl, `base image "${base.file.name}"`);
        } catch (loadErr) {
          throw Object.assign(toError(loadErr, "Image load failed"), {
            context: `Loading base image: ${base.file.name}`,
          });
        }

        if (baseImg.width === 0 || baseImg.height === 0) {
          throw new Error(`Base image "${base.file.name}" reported 0×0 dimensions — the file may be empty or corrupt.`);
        }

        const canvas = document.createElement("canvas");
        canvas.width = baseImg.width;
        canvas.height = baseImg.height;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          throw new Error(
            "Could not get a 2D canvas rendering context. This may happen if hardware acceleration is disabled or the browser has run out of GPU memory."
          );
        }

        ctx.drawImage(baseImg, 0, 0);
        ctx.drawImage(overlayImg, 0, 0, baseImg.width, baseImg.height);

        const blob = await new Promise<Blob>((res, rej) => {
          canvas.toBlob(
            (b) => b ? res(b) : rej(new Error(`canvas.toBlob() returned null for "${base.file.name}". The canvas may be too large or tainted by a cross-origin resource.`)),
            "image/png"
          );
        });

        newProcessedImages.push({
          id: base.id,
          originalName: base.file.name,
          blob,
          previewUrl: URL.createObjectURL(blob),
        });
      }

      setProcessedImages(newProcessedImages);
      toast({ title: "Done", description: `Processed ${newProcessedImages.length} image${newProcessedImages.length !== 1 ? "s" : ""}.` });
    } catch (err) {
      const error = toError(err, "Unknown error during processing");
      const context = (err as { context?: string }).context;
      console.error("[overlay-tool] Processing failed:", error);
      setProcessingError({
        message: error.message,
        stack: error.stack,
        context,
      });
      setErrorExpanded(true);
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadImage = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    
    const nameWithoutExt = filename.substring(0, filename.lastIndexOf('.'));
    a.download = `${nameWithoutExt || filename}-overlaid.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const downloadAllZip = async () => {
    if (processedImages.length === 0) return;
    
    const zip = new JSZip();
    
    processedImages.forEach(img => {
      const nameWithoutExt = img.originalName.substring(0, img.originalName.lastIndexOf('.'));
      zip.file(`${nameWithoutExt || img.originalName}-overlaid.png`, img.blob);
    });
    
    const zipBlob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = "overlaid-images.zip";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[100dvh] w-full p-4 md:p-8 flex flex-col gap-8 max-w-7xl mx-auto">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white flex items-center gap-3">
          <Layers className="text-primary w-8 h-8" />
          Overlay
        </h1>
        <p className="text-muted-foreground text-lg max-w-2xl">
          Batch apply a watermark or frame to your photos entirely in the browser.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Left Column - Inputs */}
        <div className="lg:col-span-4 flex flex-col gap-8">
          
          {/* Field B: Overlay PNG */}
          <section className="flex flex-col gap-3">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">1. Overlay</h2>
              {overlay && (
                <Button variant="ghost" size="sm" onClick={removeOverlay} className="text-muted-foreground hover:text-destructive">
                  Clear
                </Button>
              )}
            </div>
            
            {!overlay ? (
              <Card 
                className="border-dashed border-2 bg-card/50 hover:bg-card/80 transition-colors cursor-pointer group"
                onClick={() => overlayInputRef.current?.click()}
              >
                <CardContent className="p-8 flex flex-col items-center justify-center text-center gap-4 min-h-[200px]">
                  <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center group-hover:scale-110 transition-transform">
                    <Layers className="w-6 h-6 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-white mb-1">Select PNG Overlay</p>
                    <p className="text-xs text-muted-foreground">Transparent PNG only</p>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card className="overflow-hidden border border-border group relative">
                <div className="aspect-square bg-black/40 flex items-center justify-center p-4 checkerboard-bg">
                  <img src={overlay.previewUrl} alt="Overlay preview" className="max-w-full max-h-full object-contain" />
                </div>
                <div className="absolute inset-0 bg-background/80 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-sm">
                  <Button variant="secondary" onClick={() => overlayInputRef.current?.click()}>
                    Change Overlay
                  </Button>
                </div>
              </Card>
            )}
            <input 
              type="file" 
              accept="image/png" 
              className="hidden" 
              ref={overlayInputRef} 
              onChange={handleOverlayChange}
            />
          </section>

          {/* Field A: Base Images */}
          <section className="flex flex-col gap-3">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white flex items-center gap-2">
                2. Base Photos
                <span className="text-xs font-normal bg-secondary px-2 py-0.5 rounded-full text-secondary-foreground">
                  {baseImages.length}
                </span>
              </h2>
              {baseImages.length > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setBaseImages([])} className="text-muted-foreground hover:text-destructive">
                  Clear All
                </Button>
              )}
            </div>
            
            <Card 
              className="border-dashed border-2 bg-card/50 hover:bg-card/80 transition-colors cursor-pointer group"
              onClick={() => baseInputRef.current?.click()}
            >
              <CardContent className="p-6 flex flex-col items-center justify-center text-center gap-3">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center group-hover:scale-110 transition-transform">
                  <ImageIcon className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <p className="text-sm font-medium text-white mb-1">Add Photos</p>
                  <p className="text-xs text-muted-foreground">JPG, PNG, WEBP</p>
                </div>
              </CardContent>
            </Card>

            <input 
              type="file" 
              accept="image/*" 
              multiple
              className="hidden" 
              ref={baseInputRef} 
              onChange={handleBaseImagesChange}
            />

            {baseImages.length > 0 && (
              <div className="grid grid-cols-3 gap-2 mt-2">
                {baseImages.map(img => (
                  <div key={img.id} className="relative aspect-square rounded-md overflow-hidden bg-black/40 group border border-border">
                    <img src={img.previewUrl} alt="Base" className="w-full h-full object-cover" />
                    <button
                      onClick={() => removeBaseImage(img.id)}
                      className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 hover:bg-destructive transition-all"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Action */}
          <section className="mt-4 flex flex-col gap-3">
            <Button 
              size="lg" 
              className="w-full text-lg font-medium shadow-[0_0_20px_rgba(var(--primary),0.3)] hover:shadow-[0_0_30px_rgba(var(--primary),0.5)] transition-shadow"
              disabled={baseImages.length === 0 || !overlay || isProcessing}
              onClick={processImages}
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Processing...
                </>
              ) : (
                "Apply Overlay"
              )}
            </Button>

            {processingError && (
              <div className="rounded-lg border border-destructive/50 bg-destructive/10 overflow-hidden">
                <button
                  className="w-full flex items-center gap-2 px-4 py-3 text-left hover:bg-destructive/10 transition-colors"
                  onClick={() => setErrorExpanded(e => !e)}
                >
                  <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
                  <span className="text-sm font-medium text-destructive flex-1">Processing failed</span>
                  {errorExpanded ? <ChevronUp className="w-4 h-4 text-destructive/70" /> : <ChevronDown className="w-4 h-4 text-destructive/70" />}
                </button>
                {errorExpanded && (
                  <div className="px-4 pb-4 flex flex-col gap-2 border-t border-destructive/20">
                    {processingError.context && (
                      <p className="text-xs text-destructive/80 mt-3 font-mono">
                        <span className="font-semibold">Where: </span>{processingError.context}
                      </p>
                    )}
                    <p className="text-xs text-destructive font-mono break-words leading-relaxed mt-1">
                      <span className="font-semibold">Error: </span>{processingError.message}
                    </p>
                    {processingError.stack && (
                      <details className="mt-1">
                        <summary className="text-xs text-destructive/60 cursor-pointer hover:text-destructive/80 select-none">
                          Stack trace
                        </summary>
                        <pre className="mt-2 text-[10px] text-destructive/70 font-mono overflow-x-auto whitespace-pre-wrap break-all leading-relaxed bg-black/20 rounded p-2">
                          {processingError.stack}
                        </pre>
                      </details>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

        </div>

        {/* Right Column - Results */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-semibold text-white">3. Results</h2>
            {processedImages.length > 1 && (
              <Button onClick={downloadAllZip} variant="secondary" className="gap-2">
                <Archive className="w-4 h-4" />
                Download All ZIP
              </Button>
            )}
          </div>

          <Card className="min-h-[500px] border-border bg-card/30 flex flex-col">
            {processedImages.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 text-center">
                <div className="w-16 h-16 rounded-2xl bg-secondary/50 flex items-center justify-center mb-4">
                  <Image className="w-8 h-8 opacity-50" />
                </div>
                <p className="text-lg font-medium text-white mb-2">No results yet</p>
                <p className="text-sm max-w-sm">
                  Upload an overlay and some photos, then click "Apply Overlay" to see the magic happen.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
                {processedImages.map(img => (
                  <Card key={img.id} className="overflow-hidden border-border bg-card flex flex-col group">
                    <div className="aspect-square relative bg-black/40 checkerboard-bg">
                      <img src={img.previewUrl} alt="Processed result" className="w-full h-full object-contain" />
                    </div>
                    <div className="p-3 flex justify-between items-center gap-2 bg-secondary/20">
                      <p className="text-xs text-muted-foreground truncate flex-1" title={img.originalName}>
                        {img.originalName}
                      </p>
                      <Button 
                        size="sm" 
                        variant="default"
                        className="shrink-0 rounded-full w-8 h-8 p-0"
                        onClick={() => downloadImage(img.blob, img.originalName)}
                      >
                        <Download className="w-4 h-4" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </Card>
        </div>

      </div>
    </div>
  );
}

function Image(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  );
}
