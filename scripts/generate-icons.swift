#!/usr/bin/env swift
// Original little blue-black crow. One vector definition produces SVG and platform assets.
// Run from the repository root on macOS: swift scripts/generate-icons.swift
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

enum Command { case m(Double,Double), c(Double,Double,Double,Double,Double,Double), z }
struct Shape { let fill:String; let commands:[Command] }
func path(_ fill:String,_ commands:[Command])->Shape { Shape(fill:fill,commands:commands) }
func oval(_ fill:String,_ x:Double,_ y:Double,_ w:Double,_ h:Double)->Shape {
 let k=0.5522847498,rx=w/2,ry=h/2,cx=x+rx,cy=y+ry
 return path(fill,[.m(cx+rx,cy),.c(cx+rx,cy+k*ry,cx+k*rx,cy+ry,cx,cy+ry),.c(cx-k*rx,cy+ry,cx-rx,cy+k*ry,cx-rx,cy),.c(cx-rx,cy-k*ry,cx-k*rx,cy-ry,cx,cy-ry),.c(cx+k*rx,cy-ry,cx+rx,cy-k*ry,cx+rx,cy),.z])
}
// A single small crow in three-quarter view. Blue-black plumage, folded wing,
// a long gently hooked slate beak and pale-blue rim light. No parrot face mask.
let shapes:[Shape]=[
 path("E8F3FF",[.m(238,52),.c(112,52,52,112,52,238),.c(52,238,52,786,52,786),.c(52,912,112,972,238,972),.c(238,972,786,972,786,972),.c(912,972,972,912,972,786),.c(972,786,972,238,972,238),.c(972,112,912,52,786,52),.c(786,52,238,52,238,52),.z]),
 oval("CDDEF0",210,830,590,64),
 path("172B46",[.m(382,736),.c(382,815,363,864,336,910),.c(426,914,530,875,577,814),.z]),
 // Pale edge under one uninterrupted blue-black body silhouette.
 path("8BB7DE",[.m(479,170),.c(313,170,222,302,247,469),.c(195,571,198,714,274,794),.c(355,883,573,892,682,797),.c(763,721,776,593,711,497),.c(766,401,727,278,656,222),.c(612,184,544,170,479,170),.z]),
 path("172A43",[.m(482,188),.c(327,188,244,311,265,469),.c(217,578,218,707,288,781),.c(365,864,569,871,669,783),.c(746,714,756,590,692,500),.c(748,403,710,291,644,237),.c(599,202,540,188,482,188),.z]),
 // A soft crown highlight leaves face and chest the same blue-black family.
 path("233D5B",[.m(283,402),.c(278,282,367,208,480,208),.c(593,208,672,259,699,352),.c(622,299,543,294,485,310),.c(401,332,345,377,283,402),.z]),
 // Far folded wing stays within the body, not a second arm.
 path("102238",[.m(670,541),.c(725,607,729,716,668,779),.c(636,792,607,774,614,739),.c(635,679,641,608,670,541),.z]),
 // Main folded wing with a single curved feather highlight.
 path("2A4664",[.m(283,505),.c(225,579,242,720,322,775),.c(378,813,443,775,471,709),.c(432,613,368,545,283,505),.z]),
 path("3D5E7E",[.m(282,544),.c(269,635,311,721,393,744),.c(357,744,311,728,288,694),.c(264,656,255,591,282,544),.z]),
 // Long crow beak with a subtly drooping tip, completely dark (no orange).
 path("0B1728",[.m(602,382),.c(680,378,766,401,833,442),.c(852,454,864,470,864,486),.c(823,469,760,461,704,464),.c(669,489,634,495,602,479),.c(615,447,616,414,602,382),.z]),
 path("354E69",[.m(623,400),.c(692,401,763,416,824,449),.c(751,432,688,426,624,434),.z]),
 // One bright eye supports the three-quarter crow silhouette.
 oval("0A1424",522,356,65,70),
 oval("EEF6FF",538,366,20,21),
 oval("6B8CAC",558,395,9,9),
 // Short natural feet, in slate rather than warm parrot colors.
 oval("263D55",361,824,101,32),oval("263D55",542,824,101,32)
]
let root=URL(fileURLWithPath:FileManager.default.currentDirectoryPath)
let icons=root.appendingPathComponent("apps/desktop/src-tauri/icons")
try FileManager.default.createDirectory(at:icons,withIntermediateDirectories:true)
func color(_ hex:String)->CGColor { let n=UInt32(hex,radix:16)!;return CGColor(colorSpace:CGColorSpace(name:CGColorSpace.sRGB)!,components:[CGFloat((n>>16)&255)/255,CGFloat((n>>8)&255)/255,CGFloat(n&255)/255,1])! }
func cgpath(_ s:Shape)->CGPath { let p=CGMutablePath();for c in s.commands {switch c {case let .m(x,y):p.move(to:CGPoint(x:x,y:y));case let .c(a,b,c,d,e,f):p.addCurve(to:CGPoint(x:e,y:f),control1:CGPoint(x:a,y:b),control2:CGPoint(x:c,y:d));case .z:p.closeSubpath()}};return p }
func png(_ size:Int)->Data {let c=CGContext(data:nil,width:size,height:size,bitsPerComponent:8,bytesPerRow:size*4,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!;c.translateBy(x:0,y:CGFloat(size));c.scaleBy(x:CGFloat(size)/1024,y:-CGFloat(size)/1024);c.setAllowsAntialiasing(true);for shape in shapes {c.addPath(cgpath(shape));c.setFillColor(color(shape.fill));c.fillPath()};let data=NSMutableData();let dest=CGImageDestinationCreateWithData(data,UTType.png.identifier as CFString,1,nil)!;CGImageDestinationAddImage(dest,c.makeImage()!,nil);precondition(CGImageDestinationFinalize(dest));return data as Data}
func svgPath(_ s:Shape)->String {s.commands.map {switch $0 {case let .m(x,y):return "M\(x) \(y)";case let .c(a,b,c,d,e,f):return "C\(a) \(b) \(c) \(d) \(e) \(f)";case .z:return "Z"}}.joined(separator:" ")}
let svg="<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1024\" height=\"1024\" viewBox=\"0 0 1024 1024\"><title>Original little blue-black crow</title>"+shapes.map{"<path fill=\"#\($0.fill)\" d=\"\(svgPath($0))\"/>"}.joined()+"</svg>\n"
try svg.write(to:root.appendingPathComponent("assets/branding/little-crow.svg"),atomically:true,encoding:.utf8)
let sizes=[16,32,48,64,128,256,512,1024]
var images:[Int:Data]=[:]
for size in sizes {let data=png(size);images[size]=data;try data.write(to:icons.appendingPathComponent("\(size)x\(size).png"))}
try images[1024]!.write(to:icons.appendingPathComponent("icon.png"))
try images[256]!.write(to:icons.appendingPathComponent("128x128@2x.png"))
let iconset=FileManager.default.temporaryDirectory.appendingPathComponent("ade-little-crow-\(UUID().uuidString).iconset")
try FileManager.default.createDirectory(at:iconset,withIntermediateDirectories:true)
defer {try? FileManager.default.removeItem(at:iconset)}
for size in [16,32,128,256,512] {try images[size]!.write(to:iconset.appendingPathComponent("icon_\(size)x\(size).png"));try images[size*2]!.write(to:iconset.appendingPathComponent("icon_\(size)x\(size)@2x.png"))}
let task=Process();task.executableURL=URL(fileURLWithPath:"/usr/bin/iconutil");task.arguments=["-c","icns",iconset.path,"-o",icons.appendingPathComponent("icon.icns").path];try task.run();task.waitUntilExit();precondition(task.terminationStatus==0)
// ICO directory with standard PNG-compressed images; no third-party encoders.
var ico=Data();func u16(_ n:Int){ico.append(UInt8(n&255));ico.append(UInt8((n>>8)&255))};func u32(_ n:Int){for shift in [0,8,16,24]{ico.append(UInt8((n>>shift)&255))}}
let windows=[16,32,48,64,128,256];u16(0);u16(1);u16(windows.count);var offset=6+16*windows.count
for size in windows {ico.append(UInt8(size==256 ? 0:size));ico.append(UInt8(size==256 ? 0:size));ico.append(contentsOf:[0,0]);u16(1);u16(32);u32(images[size]!.count);u32(offset);offset+=images[size]!.count}
for size in windows {ico.append(images[size]!)}
try ico.write(to:icons.appendingPathComponent("icon.ico"))
print("Generated original SVG, PNG sizes, macOS ICNS and Windows ICO")
