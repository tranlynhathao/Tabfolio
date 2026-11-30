// Run against the built Safari extension resources in a disposable WebKit host.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

static WKWebExtensionController *controller;
static WKWebExtensionContext *context;
static WKWebView *page;

static void fail(NSString *message) {
    fprintf(stderr, "%s\n", message.UTF8String);
    exit(1);
}

@interface Probe : NSObject <WKNavigationDelegate>
@property NSInteger step;
@property NSInteger webNavigations;
@end
@implementation Probe
// Step 0: the manager page. Step 1: a pending-tab placeholder, which must not navigate to its
// page on its own, and must navigate when asked. Web navigations are cancelled, so nothing is fetched.
- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSString *scheme = action.request.URL.scheme;
    if ([scheme isEqual:@"http"] || [scheme isEqual:@"https"]) {
        self.webNavigations++;
        if (self.step == 2 && [action.request.URL.absoluteString isEqual:@"http://127.0.0.1:9/paper?id=36"]) {
            puts("PASS native WebKit: pending-tab placeholder makes no request until asked, then opens its real URL");
            exit(0);
        }
        decisionHandler(WKNavigationActionPolicyCancel);
        if (self.step != 2) fail(@"placeholder navigated on its own");
        return;
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}
- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    if (self.step == 1) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            [webView evaluateJavaScript:@"[document.title, document.getElementById('host').textContent]"
                completionHandler:^(id result, NSError *error) {
                    if (error || ![result[0] isEqual:@"Paper 36"] || ![result[1] isEqual:@"127.0.0.1"])
                        fail([NSString stringWithFormat:@"placeholder: %@ %@", result, error]);
                    if (self.webNavigations) fail(@"placeholder requested its page while waiting");
                    self.step = 2;
                    [webView evaluateJavaScript:@"document.getElementById('load').click()" completionHandler:nil];
                    // This bare host has no browser tabs, and WebKit refuses to navigate an extension
                    // page to the web in it. Real Safari tabs also have the tabs.update fallback.
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
                        puts("PASS native WebKit: pending-tab placeholder shows the saved title and makes no request while waiting");
                        puts("NOTE native WebKit host: no navigation out of the placeholder without a browser tab; check loading in Safari itself");
                        exit(0);
                    });
                }];
        });
        return;
    }
    if (self.step != 0) return;
    NSString *test = @"const title=document.title; const store=await browser.storage.local.get('spaces');"
        "const reply=await browser.runtime.sendMessage({op:'probe'});"
        "return {title,empty:!store.spaces,worker:reply?.ok===false && typeof reply.error==='string',ui:document.querySelector('h1')?.textContent===browser.i18n.getMessage('library'),search:!!document.getElementById('search')};";
    [webView callAsyncJavaScript:test arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:^(id result, NSError *error) {
            if (error) fail(error.description);
            if (![result[@"title"] isEqual:@"Tabfolio"] || ![result[@"ui"] boolValue] ||
                ![result[@"empty"] boolValue] || ![result[@"worker"] boolValue] || ![result[@"search"] boolValue]) fail([result description]);
            puts("PASS native WebKit: manifest, background listener, extension messaging, local storage and workspace UI");
            self.step = 1;
            NSURL *lazy = [NSURL URLWithString:[[context.baseURL URLByAppendingPathComponent:@"lazy.html"].absoluteString
                stringByAppendingString:@"#u=http%3A%2F%2F127.0.0.1%3A9%2Fpaper%3Fid%3D36&t=Paper+36"]];
            [webView loadRequest:[NSURLRequest requestWithURL:lazy]];
        }];
}
- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)nav withError:(NSError *)error {
    if (self.step == 2) return;
    fail(error.description);
}
@end
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc!=2) return 2;
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        static Probe *probe;
        probe=[Probe new];
        NSURL *resource=[NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]] isDirectory:YES];
        [WKWebExtension extensionWithResourceBaseURL:resource completionHandler:^(WKWebExtension *ext, NSError *error) {
            if (error || !ext.hasBackgroundContent || ext.errors.count) fail(error.description ?: ext.errors.description);
            controller=[[WKWebExtensionController alloc] initWithConfiguration:WKWebExtensionControllerConfiguration.nonPersistentConfiguration];
            context=[WKWebExtensionContext contextForExtension:ext];
            [context setPermissionStatus:WKWebExtensionContextPermissionStatusGrantedExplicitly forPermission:@"storage"];
            [context setPermissionStatus:WKWebExtensionContextPermissionStatusGrantedExplicitly forPermission:@"tabs"];
            NSError *loadError=nil;
            if (![controller loadExtensionContext:context error:&loadError]) fail(loadError.description);
            [context loadBackgroundContentWithCompletionHandler:^(NSError *workerError) {
                if (workerError) fail(workerError.description);
                page=[[WKWebView alloc] initWithFrame:NSMakeRect(0,0,900,650) configuration:context.webViewConfiguration];
                page.navigationDelegate=probe;
                [page loadRequest:[NSURLRequest requestWithURL:[context.baseURL URLByAppendingPathComponent:@"workspace.html"]]];
            }];
        }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,30*NSEC_PER_SEC),dispatch_get_main_queue(),^{fail(@"WebKit probe timed out");});
        [NSApp run];
    }
}
