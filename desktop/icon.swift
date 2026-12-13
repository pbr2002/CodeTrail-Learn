import AppKit
let folder=CommandLine.arguments[1]
for size in [16,32,128,256,512] {
  for scale in [1,2] {
    let n=size*scale
    let bmp=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:n,pixelsHigh:n,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
    let gc=NSGraphicsContext(bitmapImageRep:bmp)!
    NSGraphicsContext.current=gc
    gc.cgContext.scaleBy(x:CGFloat(n)/100,y:CGFloat(n)/100)
    let r=NSRect(x:8,y:8,width:84,height:84)
    let tile=NSBezierPath(roundedRect:r,xRadius:19,yRadius:19)
    NSColor(white:0.075,alpha:1).setFill()
    tile.fill()
    NSColor(white:0.30,alpha:1).setStroke()
    tile.lineWidth=0.8
    tile.stroke()
    let book=NSBezierPath()
    book.move(to:NSPoint(x:50,y:30))
    book.curve(to:NSPoint(x:24,y:35),controlPoint1:NSPoint(x:42,y:36),controlPoint2:NSPoint(x:32,y:37))
    book.line(to:NSPoint(x:24,y:68))
    book.curve(to:NSPoint(x:50,y:64),controlPoint1:NSPoint(x:33,y:71),controlPoint2:NSPoint(x:43,y:69))
    book.curve(to:NSPoint(x:76,y:68),controlPoint1:NSPoint(x:57,y:69),controlPoint2:NSPoint(x:67,y:71))
    book.line(to:NSPoint(x:76,y:35))
    book.curve(to:NSPoint(x:50,y:30),controlPoint1:NSPoint(x:68,y:37),controlPoint2:NSPoint(x:58,y:36))
    book.close()
    NSColor(white:0.97,alpha:1).setStroke()
    book.lineWidth=3.7
    book.lineJoinStyle = .round
    book.stroke()
    func path(_ pts:[(CGFloat,CGFloat)],_ width:CGFloat,_ tone:CGFloat) {
     let p=NSBezierPath()
     p.move(to:NSPoint(x:pts[0].0,y:pts[0].1))
     for (x,y) in pts.dropFirst(){p.line(to:NSPoint(x:x,y:y))}
     p.lineWidth=width; p.lineCapStyle = .round; p.lineJoinStyle = .round
     NSColor(white:tone,alpha:1).setStroke();p.stroke()
    }
    path([(50,62),(50,34)],1.25,0.39)
    path([(39,57),(32,51),(39,45)],3.5,0.97)
    path([(61,57),(68,51),(61,45)],3.5,0.97)
    let name="icon_\(size)x\(size)"+(scale==2 ? "@2x" : "")+".png"
    try bmp.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:folder+"/"+name))
  }
}
