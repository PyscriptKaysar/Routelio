//! Keep a ref attached to the same control when UIA forgets who it is.
//!
//! # Reason
//! Refs are keyed by UIA runtime id, which is stable for real controls. But
//! the parts of a control that have no window of their own — list rows, a
//! combo's drop button, a title bar's menu — get a *new* runtime id on every
//! walk in classic Win32/WinForms apps. Measured on the test form: each look
//! "removed" four list items and "added" four identical ones.
//!
//! That breaks two promises at once. The model's `e24` stops existing between
//! its look and its click. Worse, a click that did nothing shows a diff full
//! of churn and gets reported as "the window changed" — the exact lie this
//! layer exists to prevent.
//!
//! So after each walk, nodes that came back with a new id are matched to the
//! previous snapshot by where they sit: same parent, same role, same name
//! (or same position, when the row count for that role didn't change).

use std::collections::{HashMap, HashSet};

use super::diff::parse_ref;
use crate::uia::UINode;

type NamedKey = (u32, String, String, u32);
type PositionKey = (u32, String, u32);

/// Where every ref sat in a snapshot, in a form the next one can look up.
#[derive(Default)]
pub struct Shape {
    /// (parent, role, name, nth sibling with that role+name) → ref
    named: HashMap<NamedKey, u32>,
    /// (parent, role, nth sibling with that role) → ref
    positional: HashMap<PositionKey, u32>,
    /// (parent, role) → how many children had that role
    role_counts: HashMap<(u32, String), u32>,
}

struct ChildKey {
    role: String,
    name: String,
    nth_named: u32,
    nth_role: u32,
}

/// Compute each child's sibling ordinals, in document order.
fn child_keys(node: &UINode) -> (Vec<ChildKey>, HashMap<String, u32>) {
    let mut by_name: HashMap<(String, String), u32> = HashMap::new();
    let mut by_role: HashMap<String, u32> = HashMap::new();
    let mut keys = Vec::with_capacity(node.children.len());
    for child in &node.children {
        let role = child.attributes.role.clone();
        let name = child.attributes.name.clone().unwrap_or_default();
        let named = by_name.entry((role.clone(), name.clone())).or_insert(0);
        let positional = by_role.entry(role.clone()).or_insert(0);
        keys.push(ChildKey { role, name, nth_named: *named, nth_role: *positional });
        *named += 1;
        *positional += 1;
    }
    (keys, by_role)
}

fn ref_of(node: &UINode) -> Option<u32> {
    node.id.as_deref().and_then(parse_ref)
}

pub fn shape_of(tree: &UINode) -> Shape {
    let mut shape = Shape::default();
    record(tree, &mut shape);
    shape
}

fn record(node: &UINode, shape: &mut Shape) {
    if let Some(parent) = ref_of(node) {
        let (keys, role_totals) = child_keys(node);
        for (child, key) in node.children.iter().zip(keys) {
            if let Some(r) = ref_of(child) {
                shape.named.insert((parent, key.role.clone(), key.name, key.nth_named), r);
                shape.positional.insert((parent, key.role, key.nth_role), r);
            }
        }
        for (role, total) in role_totals {
            shape.role_counts.insert((parent, role), total);
        }
    }
    for child in &node.children {
        record(child, shape);
    }
}

fn collect_refs(node: &UINode, out: &mut HashSet<u32>) {
    if let Some(r) = ref_of(node) {
        out.insert(r);
    }
    for child in &node.children {
        collect_refs(child, out);
    }
}

/// Give nodes in `fresh` (refs minted during this walk) their old ref back
/// when they sit where a node sat last time. Returns `new ref → old ref`.
pub fn reconcile(tree: &mut UINode, previous: &Shape, fresh: &HashSet<u32>) -> HashMap<u32, u32> {
    let mut renames = HashMap::new();
    if fresh.is_empty() {
        return renames;
    }
    // Refs that are spoken for: everything in the tree that kept its identity.
    let mut taken = HashSet::new();
    collect_refs(tree, &mut taken);
    taken.retain(|r| !fresh.contains(r));

    restore(tree, previous, fresh, &mut taken, &mut renames);
    renames
}

fn restore(
    node: &mut UINode,
    previous: &Shape,
    fresh: &HashSet<u32>,
    taken: &mut HashSet<u32>,
    renames: &mut HashMap<u32, u32>,
) {
    if let Some(parent) = ref_of(node) {
        let (keys, role_totals) = child_keys(node);
        for (child, key) in node.children.iter_mut().zip(keys) {
            let Some(current) = ref_of(child).filter(|r| fresh.contains(r)) else {
                continue;
            };
            let by_name = previous.named.get(&(parent, key.role.clone(), key.name.clone(), key.nth_named)).copied();
            // Reason: position alone is only trustworthy when no sibling of
            // this role was added or removed — otherwise every row after the
            // change would inherit its neighbour's ref.
            let same_count = previous.role_counts.get(&(parent, key.role.clone())) == role_totals.get(&key.role);
            let by_position = same_count
                .then(|| previous.positional.get(&(parent, key.role.clone(), key.nth_role)).copied())
                .flatten();

            if let Some(old) = by_name.or(by_position).filter(|old| !taken.contains(old)) {
                child.id = Some(format!("e{old}"));
                taken.insert(old);
                renames.insert(current, old);
            }
        }
    }
    for child in &mut node.children {
        restore(child, previous, fresh, taken, renames);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::uia::UIElementAttributes;

    fn node(r: u32, role: &str, name: &str, children: Vec<UINode>) -> UINode {
        UINode {
            id: Some(format!("e{r}")),
            attributes: UIElementAttributes {
                role: role.to_string(),
                name: (!name.is_empty()).then(|| name.to_string()),
                value: None,
                bounds: None,
                enabled: None,
                is_focused: None,
                text: None,
                description: None,
                label: None,
                state: None,
                format: None,
            },
            children,
        }
    }

    fn refs(tree: &UINode) -> Vec<u32> {
        let mut out = Vec::new();
        fn walk(n: &UINode, out: &mut Vec<u32>) {
            out.extend(ref_of(n));
            n.children.iter().for_each(|c| walk(c, out));
        }
        walk(tree, &mut out);
        out
    }

    #[test]
    fn rows_that_came_back_with_new_ids_get_their_refs_back() {
        let before = node(1, "Window", "Form", vec![node(2, "List", "Items", vec![
            node(3, "ListItem", "Rebar 12mm", vec![]),
            node(4, "ListItem", "Rebar 16mm", vec![]),
        ])]);
        // Same window, but the rows were handed new runtime ids → new refs.
        let mut after = node(1, "Window", "Form", vec![node(2, "List", "Items", vec![
            node(10, "ListItem", "Rebar 12mm", vec![]),
            node(11, "ListItem", "Rebar 16mm", vec![]),
        ])]);
        let renames = reconcile(&mut after, &shape_of(&before), &HashSet::from([10, 11]));
        assert_eq!(refs(&after), vec![1, 2, 3, 4]);
        assert_eq!(renames, HashMap::from([(10, 3), (11, 4)]));
    }

    #[test]
    fn a_renamed_control_keeps_its_ref_by_position() {
        let before = node(1, "Window", "", vec![node(2, "Text", "Status: idle", vec![]), node(3, "Button", "Go", vec![])]);
        let mut after = node(1, "Window", "", vec![node(9, "Text", "Status: submitted", vec![]), node(3, "Button", "Go", vec![])]);
        reconcile(&mut after, &shape_of(&before), &HashSet::from([9]));
        assert_eq!(refs(&after), vec![1, 2, 3]);
    }

    #[test]
    fn genuinely_new_rows_keep_their_new_refs() {
        let before = node(1, "List", "", vec![node(2, "ListItem", "a", vec![])]);
        let mut after = node(1, "List", "", vec![node(8, "ListItem", "a", vec![]), node(9, "ListItem", "b", vec![])]);
        reconcile(&mut after, &shape_of(&before), &HashSet::from([8, 9]));
        // "a" is matched by name; "b" is new — the row count changed, so
        // position is not trusted and it must not steal anyone's ref.
        assert_eq!(refs(&after), vec![1, 2, 9]);
    }

    #[test]
    fn duplicate_names_are_told_apart_by_order() {
        let before = node(1, "Group", "", vec![node(2, "Button", "Delete", vec![]), node(3, "Button", "Delete", vec![])]);
        let mut after = node(1, "Group", "", vec![node(7, "Button", "Delete", vec![]), node(8, "Button", "Delete", vec![])]);
        reconcile(&mut after, &shape_of(&before), &HashSet::from([7, 8]));
        assert_eq!(refs(&after), vec![1, 2, 3]);
    }

    #[test]
    fn a_ref_still_held_by_a_stable_node_is_never_reassigned() {
        let before = node(1, "Group", "", vec![node(2, "Button", "A", vec![])]);
        // Ref 2 survived on a node that now sits elsewhere; the fresh node in
        // its old slot must not be given 2 as well.
        let mut after = node(1, "Group", "", vec![node(5, "Button", "A", vec![]), node(6, "Pane", "", vec![node(2, "Button", "A", vec![])])]);
        reconcile(&mut after, &shape_of(&before), &HashSet::from([5, 6]));
        let all = refs(&after);
        assert_eq!(all.iter().filter(|r| **r == 2).count(), 1);
    }

    #[test]
    fn nothing_fresh_means_nothing_to_do() {
        let before = node(1, "Window", "", vec![node(2, "Button", "A", vec![])]);
        let mut after = node(1, "Window", "", vec![node(2, "Button", "A", vec![])]);
        assert!(reconcile(&mut after, &shape_of(&before), &HashSet::new()).is_empty());
    }
}
