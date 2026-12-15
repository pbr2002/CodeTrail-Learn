import AppKit
@preconcurrency import WebKit

final class Workspace: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply, NSWindowDelegate {
    var window: NSWindow!
    var view: WKWebView!
    var folder: URL?
    var busy = false
    var loginProcess: Process?
    var mapProcess: Process?
    var mapCancelRequested = false

    func applicationDidFinishLaunching(_ note: Notification) {
        let menu = NSMenu()
        func submenu(_ title: String, _ entries: [(String,String,String)]) {
            let item=NSMenuItem(), sub=NSMenu(title:title)
            menu.addItem(item)
            item.submenu=sub
            for (label,selector,key) in entries {
                sub.addItem(withTitle:label,action:NSSelectorFromString(selector),keyEquivalent:key)
            }
        }
        submenu("Learn Code",[("退出 Learn Code","terminate:","q")])
        submenu("编辑",[("撤销","undo:","z"),("重做","redo:","Z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")])
        NSApp.mainMenu=menu
        let config=WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self,contentWorld:.page,name:"desk")
        config.websiteDataStore = .nonPersistent()
        view=WKWebView(frame:.zero,configuration:config)
        view.navigationDelegate=self
        window=NSWindow(contentRect:NSRect(x:0,y:0,width:1280,height:800),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        window.title="Learn Code"
        window.contentView=view
        window.delegate=self
        window.isReleasedWhenClosed=false
        window.minSize=NSSize(width:900,height:580)
        if let r=NSScreen.main?.visibleFrame {
            window.setContentSize(NSSize(width:min(1440,r.width*0.94),height:min(900,r.height*0.9)))
        }
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        if let file=Bundle.main.url(forResource:"desk",withExtension:"html"),
           let html=try? String(contentsOf:file,encoding:.utf8) {
            view.loadHTMLString(html,baseURL:nil)
        } else {
            let alert=NSAlert()
            alert.messageText="缺少 Learn Code 界面文件。请重新构建应用。"
            alert.runModal()
            NSApp.terminate(nil)
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func windowShouldClose(_ sender:NSWindow)->Bool {
        if busy && loginProcess == nil {NSSound.beep();return false}
        if window.isDocumentEdited {
            guard applicationShouldTerminate(NSApp) == .terminateNow else {return false}
            window.isDocumentEdited=false
        }
        cancelLogin()
        return true
    }
    func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {
        if busy && loginProcess == nil {return .terminateCancel}
        if window.isDocumentEdited {
            let a=NSAlert()
            a.messageText="放弃尚未保存的编辑？"
            a.addButton(withTitle:"继续编辑")
            a.addButton(withTitle:"放弃并退出")
            if a.runModal() != .alertSecondButtonReturn {return .terminateCancel}
        }
        cancelLogin()
        return .terminateNow
    }
    func cancelLogin() {
        if let p=loginProcess,p.isRunning {p.terminate()}
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,
                 decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        decisionHandler(action.request.url?.absoluteString=="about:blank" ? .allow : .cancel)
    }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage,
                               replyHandler:@escaping(Any?,String?)->Void) {
        guard message.webView === view, message.frameInfo.isMainFrame,
              var item=message.body as? [String:Any], let action=item["action"] as? String else {
            replyHandler(nil,"无效请求");return
        }
        if action=="dirty" {
            window.isDocumentEdited=(item["value"] as? Bool)==true
            replyHandler("{}",nil);return
        }
        if action=="cancel_login" {
            cancelLogin()
            replyHandler("{\"data\":{}}",nil);return
        }
        if action=="cancel_map" {
            if let p=mapProcess,p.isRunning {
                mapCancelRequested=true
                p.terminate()
            }
            replyHandler("{\"data\":{}}",nil);return
        }
        guard !busy else {replyHandler(nil,"请等上一步完成。");return}
        if action=="choose" {
            let chooser=NSOpenPanel()
            chooser.canChooseDirectories=true
            chooser.canChooseFiles=false
            chooser.prompt="打开项目"
            chooser.message="打开有权使用的代码目录。选中的改动和课程保留在这台 Mac。"
            guard chooser.runModal() == .OK, let chosen=chooser.url else {
                replyHandler("{\"data\":null}",nil);return
            }
            folder=chosen.resolvingSymlinksInPath()
            item["action"]="scan"
        }
        // Only the native chooser can grant access to the workspace.
        item["root"]=folder?.path ?? ""
        guard let input=try? JSONSerialization.data(withJSONObject:item), input.count<4_000_000,
              let script=Bundle.main.url(forResource:"desk",withExtension:"py") else {
            replyHandler(nil,"内容过大或组件缺失。");return
        }
        let task=Process(), source=Pipe(), output=Pipe()
        task.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
        task.arguments=["-E","-s","-B",script.path]
        task.currentDirectoryURL=script.deletingLastPathComponent()
        task.standardInput=source
        task.standardOutput=output
        task.standardError=FileHandle.nullDevice
        do {try task.run()}
        catch {replyHandler(nil,"无法启动本地助手。");return}
        busy=true
        if action=="switch_account" {loginProcess=task}
        if action=="map_enhance" {mapProcess=task;mapCancelRequested=false}
        DispatchQueue.global(qos:.userInitiated).async {
            var result:String?
            do {
                try source.fileHandleForWriting.write(contentsOf:input)
                try source.fileHandleForWriting.close()
                let data=output.fileHandleForReading.readDataToEndOfFile()
                task.waitUntilExit()
                if task.terminationStatus==0 {result=String(data:data,encoding:.utf8)}
            } catch {}
            let reply=result
            DispatchQueue.main.async {
                self.busy=false
                self.loginProcess=nil
                let cancelled=action=="map_enhance" && self.mapCancelRequested
                self.mapProcess=nil
                self.mapCancelRequested=false
                if let text=reply {replyHandler(text,nil)}
                else if cancelled {replyHandler("{\"data\":{\"cancelled\":true}}",nil)}
                else {replyHandler(nil,"无法启动本地助手。请确认已安装 Apple 命令行工具。")}
            }
        }
    }
}
let app=NSApplication.shared
let mainWindow=Workspace()
app.delegate=mainWindow
app.setActivationPolicy(.regular)
app.run()
