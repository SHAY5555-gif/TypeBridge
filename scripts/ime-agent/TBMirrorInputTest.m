// In-process tests only. No visible window, device or global input.
#import "TBMirrorInput.m"
#include <assert.h>

static void waitFor(BOOL (^condition)(void)) {
    double until = NSProcessInfo.processInfo.systemUptime + 6;
    while (!condition() && NSProcessInfo.processInfo.systemUptime < until) {
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.002]];
    }
    assert(condition());
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        assert(argc == 2);
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        NSURL *fixture = [NSURL fileURLWithPath:@(argv[1])];
        NSWindow *hidden = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 340, 200)
                styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:YES];
        assert(!hidden.isVisible);
        TBMirrorLink *accessory = TBInstallAgentInput(hidden, @"mirror0", fixture);
        TBMirrorField *field = (TBMirrorField *)hidden.titlebarAccessoryViewControllers.lastObject.view;
        assert([field.accessibilityIdentifier isEqualToString:@"typebridge.insert_text"]);
        assert([field.accessibilityLabel isEqualToString:@"TypeBridge AI"]);
        assert([field isAccessibilityElement]);
        assert([field.accessibilityRole isEqualToString:NSAccessibilityTextFieldRole]);
        assert([field isAccessibilitySelectorAllowed:@selector(setAccessibilityValue:)]);
        waitFor(^BOOL{ return [accessory.status isEqualToString:@"READY"]; });
        [field setAccessibilityValue:@"10"];
        assert([field.accessibilityHelp hasPrefix:@"NOT_SENT"]);
        accessory.focused = ^BOOL{ return YES; }; // Simulate just this test window being key.
        NSString *request = NSUUID.UUID.UUIDString;
        NSString *packet = [NSString stringWithFormat:@"\036TB1 %@ %@ 测试10", accessory.generation, request];
        [accessory cancel];
        [field setAccessibilityValue:packet];
        assert([field.accessibilityHelp hasPrefix:@"NOT_SENT 0 "]);
        packet = [NSString stringWithFormat:@"\036TB1 %@ %@ 测试10", accessory.generation, request];
        [field setAccessibilityValue:packet];
        assert([field.accessibilityHelp hasPrefix:[@"PENDING 1 " stringByAppendingString:request]]);
        assert(accessory.reservingText);
        [field setAccessibilityValue:@"10"];
        assert([field.accessibilityHelp hasPrefix:@"NOT_SENT"]);
        waitFor(^BOOL{ return [accessory.status isEqualToString:@"COMMIT_ACCEPTED"]; });
        assert([field.accessibilityHelp hasPrefix:[@"COMMIT_ACCEPTED 1 " stringByAppendingString:request]]);
        [field setAccessibilityValue:packet];
        assert([field.accessibilityHelp hasPrefix:@"NOT_SENT 1 "]);
        assert(accessory.sequence == 1);
        assert(!hidden.isVisible);
        [accessory close];
        __block int active = 1;
        NSMutableArray<TBMirrorLink *> *windows = [NSMutableArray array];
        for (int i = 0; i < 3; i++) {
            TBMirrorLink *link = [TBMirrorLink new];
            link.focused = ^BOOL{ return active == i; };
            [windows addObject:link];
            [link open:[NSString stringWithFormat:@"mirror%d", i] worker:fixture];
        }
        for (TBMirrorLink *link in windows) {
            waitFor(^BOOL{ return [link.status isEqualToString:@"READY"]; });
        }
        assert(![windows[0] submit:@"10"]);
        assert(![windows[2] submit:@"10"]);
        assert([windows[1] submit:@"not delivered"]);
        [windows[1] cancel];
        active = 0;
        waitFor(^BOOL{ return [windows[1].status isEqualToString:@"FOCUS_CHANGED"]; });
        for (int i = 0; i < 3; i++) {
            active = i;
            TBMirrorLink *link = windows[i];
            NSArray *samples = @[@"测试10", @"烤鸡胸肉饭", @"שלום 北京 10 Hello 🙂"];
            assert([link submit:samples[i]]);
            assert(![link submit:@"10"]);
            waitFor(^BOOL{ return [link.status isEqualToString:@"COMMIT_ACCEPTED"]; });
        }
        for (TBMirrorLink *link in windows) {
            [link close];
            assert(![link submit:@"after close"]);
        }
        TBMirrorLink *late = windows[2];
        __block int checks = 0;
        late.focused = ^BOOL{ return ++checks < 3; };
        [late open:@"late" worker:fixture];
        waitFor(^BOOL{ return [late.status isEqualToString:@"READY"]; });
        assert([late submit:@"测试10"]);
        waitFor(^BOOL{ return [late.status isEqualToString:@"FOCUS_CHANGED"]; });
        [late close];
        late.focused = ^BOOL{ return YES; };
        [late open:@"lost" worker:fixture];
        waitFor(^BOOL{ return [late.status isEqualToString:@"READY"]; });
        assert([late submit:@"测试10"]);
        waitFor(^BOOL{ return [late.status isEqualToString:@"UNKNOWN"]; });
        [late open:@"mirror2" worker:fixture];
        waitFor(^BOOL{ return [late.status isEqualToString:@"READY"]; });
        assert([late submit:@"שלום 北京 10 Hello 🙂"]);
        waitFor(^BOOL{ return [late.status isEqualToString:@"COMMIT_ACCEPTED"]; });
        [late close];
        puts("Three mirror links passed");
    }
}
