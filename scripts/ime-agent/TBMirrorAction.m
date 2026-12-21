// Local action for a controller that can supply a complete string on stdin.
// No device selection, focus changes, command-line text or clipboard access.
#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#include <unistd.h>

static id TBAttribute(AXUIElementRef element, CFStringRef name) {
    CFTypeRef raw = NULL;
    if (!element || AXUIElementCopyAttributeValue(element, name, &raw) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(raw);
}

static NSArray *TBState(AXUIElementRef target) {
    NSString *reply = TBAttribute(target, kAXHelpAttribute);
    if (![reply isKindOfClass:NSString.class] || reply.length > 128) return nil;
    NSArray *parts = [reply componentsSeparatedByString:@" "];
    return parts.count == 4 ? parts : nil;
}

// Only walk the active mirror's own accessibility hierarchy. Do not read
// AXValue, screen pixels, text contents or titles of other windows.
static BOOL TBFind(AXUIElementRef root, NSMutableArray *found, int depth, int *budget) {
    if (!root || depth > 12 || --*budget < 0) return NO;
    if ([TBAttribute(root, kAXIdentifierAttribute) isEqual:@"typebridge.insert_text"]) {
        [found addObject:(__bridge id)root];
        return found.count == 1;
    }
    for (id child in TBAttribute(root, kAXChildrenAttribute)) {
        if (!TBFind((__bridge AXUIElementRef)child, found, depth + 1, budget)) return NO;
    }
    return YES;
}

static NSString *TBInsert(AXUIElementRef app, BOOL (^current)(void), NSString *request, NSString *text) {
    if (![text isKindOfClass:NSString.class] || !text.length || text.length > 8192 ||
        [text rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet].location != NSNotFound) return @"REJECTED";
    AXUIElementSetMessagingTimeout(app, 0.5);
    id window = TBAttribute(app, kAXFocusedWindowAttribute);
    NSMutableArray *matches = [NSMutableArray array];
    int budget = 128;
    if (!current() || !TBFind((__bridge AXUIElementRef)window, matches, 0, &budget) || matches.count != 1)
        return @"AMBIGUOUS_TARGET";
    AXUIElementRef target = (__bridge AXUIElementRef)matches.firstObject;
    Boolean writable = false;
    if (AXUIElementIsAttributeSettable(target, kAXValueAttribute, &writable) != kAXErrorSuccess || !writable)
        return @"UNAVAILABLE";
    NSArray *before = TBState(target);
    if (!before) return @"UNAVAILABLE";
    // Only terminal codes from the expected protocol may leave this process.
    NSArray *unavailable = @[@"NO_EDITOR", @"IME_NOT_ACTIVE", @"AGENT_DISABLED", @"SENSITIVE_FIELD",
        @"DISCONNECTED", @"AMBIGUOUS_TARGET", @"COMPOSING_BUSY", @"SESSION_BUSY", @"NO_USB_TARGET",
        @"CONNECTING", @"UNKNOWN", @"PENDING", @"UNAVAILABLE"];
    if ([unavailable containsObject:before[0]]) return before[0];
    NSUInteger expected = [before[1] integerValue] + 1;
    NSString *packet = [NSString stringWithFormat:@"\036TB1 %@ %@ %@", before[3], request, text];
    if (![window isEqual:TBAttribute(app, kAXFocusedWindowAttribute)] || !current()) return @"FOCUS_CHANGED";
    AXError result = AXUIElementSetAttributeValue(target, kAXValueAttribute, (__bridge CFStringRef)packet);
    if (result != kAXErrorSuccess) return @"UNKNOWN";

    double deadline = NSProcessInfo.processInfo.systemUptime + 2.75;
    do {
        NSArray *after = TBState(target);
        if (!after || ![after[2] isEqual:request]) return @"UNKNOWN";
        if ([after[0] isEqual:@"NOT_SENT"]) return @"NOT_SENT";
        if ([after[1] integerValue] != expected) return @"UNKNOWN";
        if (![after[0] isEqual:@"PENDING"]) {
            NSArray *results = @[@"COMMIT_ACCEPTED", @"REJECTED", @"FOCUS_CHANGED", @"SENSITIVE_FIELD",
                @"NO_EDITOR", @"COMPOSING_BUSY", @"CANCELLED", @"DUPLICATE", @"IME_NOT_ACTIVE", @"AGENT_DISABLED"];
            if (![results containsObject:after[0]] || !current() ||
                ![window isEqual:TBAttribute(app, kAXFocusedWindowAttribute)]) return @"UNKNOWN";
            return after[0];
        }
        usleep(3000);
    } while (NSProcessInfo.processInfo.systemUptime < deadline);
    return @"UNKNOWN";
}

#ifndef TB_ACTION_TEST
static NSString *TBDispatch(NSString *request, NSString *value) {
    if (!AXIsProcessTrusted()) return @"ACCESSIBILITY_UNAVAILABLE";
    NSRunningApplication *mirror = NSWorkspace.sharedWorkspace.frontmostApplication;
    NSURL *client = [[NSBundle.mainBundle.executableURL.URLByResolvingSymlinksInPath URLByDeletingLastPathComponent]
                     URLByAppendingPathComponent:@"scrcpy-unicode"];
    if (!mirror || ![mirror.executableURL.URLByResolvingSymlinksInPath.path isEqual:client.path])
        return @"NO_ACTIVE_MIRROR";
    AXUIElementRef app = AXUIElementCreateApplication(mirror.processIdentifier);
    NSString *result = TBInsert(app, ^BOOL{
        return !mirror.terminated && mirror.active &&
               NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == mirror.processIdentifier;
    }, request, value);
    CFRelease(app);
    return result;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        NSString *request = NSUUID.UUID.UUIDString;
        double start = NSProcessInfo.processInfo.systemUptime;
        // One invocation consumes exactly one UTF-8 string. Retain surrounding spaces.
        uint8_t buffer[24577];
        size_t size = argc == 1 && !isatty(STDIN_FILENO) ? fread(buffer, 1, sizeof(buffer), stdin) : 0;
        NSString *text = size && size < sizeof(buffer) && !ferror(stdin)
            ? [[NSString alloc] initWithBytes:buffer length:size encoding:NSUTF8StringEncoding] : nil;
        NSString *status = text ? TBDispatch(request, text) : @"REJECTED";
        printf("{\"requestId\":\"%s\",\"status\":\"%s\",\"elapsedMs\":%.2f}\n",
               request.UTF8String, status.UTF8String, (NSProcessInfo.processInfo.systemUptime - start) * 1000.0);
        return [status isEqualToString:@"COMMIT_ACCEPTED"] ? 0 : 1;
    }
}
#endif
