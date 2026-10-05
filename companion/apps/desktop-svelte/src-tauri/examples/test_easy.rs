//! UIA tree tester
//! 
//! Run: cargo run --example test_easy
//! Then quickly click on the app you want to test (Notepad, Chrome, etc.)

use desktop_lib::uia;
use std::fs;
use std::thread;
use std::time::Duration;

fn main() {
    println!("🔍 UIA Tree Tester");
    println!("==================\n");
    
    println!("⏰ 5 seconds to click on the app you want to test!\n");
    
    for i in (1..=5).rev() {
        println!("   {}...", i);
        thread::sleep(Duration::from_secs(1));
    }
    
    println!("\n🔄 Capturing...\n");
    
    match uia::get_focused_window_tree(Some(5)) {
        Ok(tree) => {
            let window_name = tree.attributes.name.as_deref().unwrap_or("<No Name>");
            
            println!("✅ SUCCESS!\n");
            println!("📱 Window: {}", window_name);
            println!("👶 Children: {} elements\n", tree.children.len());
            
            // Save to JSON file
            let json = serde_json::to_string_pretty(&tree).unwrap();
            let filename = "uia_tree_output.json";
            
            if let Err(e) = fs::write(filename, &json) {
                println!("❌ Failed to save JSON: {}", e);
            } else {
                println!("💾 Saved to: {}", filename);
                println!("   {} bytes", json.len());
            }
        }
        Err(e) => {
            println!("❌ FAILED: {}\n", e);
            println!("💡 Make sure you clicked on a window during countdown");
        }
    }
}
