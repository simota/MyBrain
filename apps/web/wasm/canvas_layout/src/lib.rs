const RECORD_FIELDS: usize = 4;
const OUTPUT_FIELDS: usize = 2;
const BYTES_PER_I32: usize = 4;

const CANVAS_MIN_X: i32 = -400;
const CANVAS_MAX_X: i32 = 500;
const CANVAS_MIN_Y: i32 = -300;
const CANVAS_MAX_Y: i32 = 400;

const COL_STEP: f64 = 40.0;
const GAP_PCT: f64 = 8.0;
const BRANCH_GAP_PCT: f64 = 14.0;
const NODE_BASE_PX: f64 = 56.0;
const NODE_SUBITEM_PX: f64 = 20.0;
const MARKDOWN_LINE_PX: f64 = 14.0;
const MAX_MARKDOWN_EXTRA_PX: f64 = 168.0;
const REF_CANVAS_PX: f64 = 700.0;

#[derive(Clone, Debug)]
struct NodeRecord {
    parent_index: i32,
    is_theme_candidate: bool,
    subitem_count: i32,
    markdown_line_count: i32,
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len);
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// # Safety
///
/// `ptr` must come from `alloc(len)` in this module, with the same `len`, and must not be used again.
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    drop(Vec::from_raw_parts(ptr, 0, len));
}

/// # Safety
///
/// `input_ptr` must be readable for `node_count * RECORD_FIELDS * BYTES_PER_I32` bytes and `output_ptr`
/// writable for `node_count * OUTPUT_FIELDS * BYTES_PER_I32` bytes, and the two ranges must not overlap.
#[no_mangle]
pub unsafe extern "C" fn compute_auto_layout(
    input_ptr: *const u8,
    node_count: usize,
    output_ptr: *mut u8,
) -> i32 {
    if node_count == 0 {
        return 0;
    }
    if input_ptr.is_null() || output_ptr.is_null() {
        return -1;
    }

    let input_len = node_count * RECORD_FIELDS * BYTES_PER_I32;
    let output_len = node_count * OUTPUT_FIELDS * BYTES_PER_I32;
    let input = std::slice::from_raw_parts(input_ptr, input_len);
    let output = std::slice::from_raw_parts_mut(output_ptr, output_len);

    let records = read_records(input, node_count);
    let positions = compute_positions(&records);
    for (index, (x, y)) in positions.iter().enumerate() {
        write_i32(output, index * OUTPUT_FIELDS, *x);
        write_i32(output, index * OUTPUT_FIELDS + 1, *y);
    }

    0
}

fn read_records(input: &[u8], node_count: usize) -> Vec<NodeRecord> {
    (0..node_count)
        .map(|index| {
            let base = index * RECORD_FIELDS;
            NodeRecord {
                parent_index: read_i32(input, base),
                is_theme_candidate: read_i32(input, base + 1) != 0,
                subitem_count: read_i32(input, base + 2).max(0),
                markdown_line_count: read_i32(input, base + 3).max(0),
            }
        })
        .collect()
}

fn read_i32(bytes: &[u8], field_index: usize) -> i32 {
    let start = field_index * BYTES_PER_I32;
    i32::from_le_bytes([
        bytes[start],
        bytes[start + 1],
        bytes[start + 2],
        bytes[start + 3],
    ])
}

fn write_i32(bytes: &mut [u8], field_index: usize, value: i32) {
    let start = field_index * BYTES_PER_I32;
    bytes[start..start + BYTES_PER_I32].copy_from_slice(&value.to_le_bytes());
}

fn height_pct_of(node: &NodeRecord) -> f64 {
    let markdown_extra_px =
        (node.markdown_line_count as f64 * MARKDOWN_LINE_PX).min(MAX_MARKDOWN_EXTRA_PX);
    ((NODE_BASE_PX + node.subitem_count as f64 * NODE_SUBITEM_PX + markdown_extra_px)
        / REF_CANVAS_PX)
        * 100.0
}

fn clamp(value: f64, min: i32, max: i32) -> f64 {
    value.min(max as f64).max(min as f64)
}

fn js_round(value: f64) -> i32 {
    (value + 0.5).floor() as i32
}

fn point_to_position(x: f64, y: f64) -> (i32, i32) {
    (
        js_round(clamp(x, CANVAS_MIN_X, CANVAS_MAX_X)),
        js_round(clamp(y, CANVAS_MIN_Y, CANVAS_MAX_Y)),
    )
}

fn compute_positions(nodes: &[NodeRecord]) -> Vec<(i32, i32)> {
    let len = nodes.len();
    if len == 0 {
        return Vec::new();
    }

    let depths = compute_depths(nodes);
    let roots: Vec<usize> = nodes
        .iter()
        .enumerate()
        .filter_map(|(index, _node)| (depths[index] == 0).then_some(index))
        .collect();

    let designated = roots
        .iter()
        .copied()
        .find(|index| nodes[*index].is_theme_candidate);
    let theme = if roots.len() == 1 {
        roots.first().copied()
    } else {
        designated
    };

    let mut children_of = vec![Vec::<usize>::new(); len];
    for (index, node) in nodes.iter().enumerate() {
        if depths[index] == 0 || node.parent_index < 0 {
            continue;
        }
        let parent_index = node.parent_index as usize;
        if parent_index < len {
            children_of[parent_index].push(index);
        }
    }

    if let Some(theme_index) = theme {
        for root in &roots {
            if *root != theme_index {
                children_of[theme_index].push(*root);
            }
        }
    }

    for children in &mut children_of {
        children.sort_unstable();
    }

    let branches: Vec<usize> = match theme {
        Some(theme_index) => children_of[theme_index].clone(),
        None => roots.clone(),
    };

    let mut weighted: Vec<(usize, f64)> = branches
        .iter()
        .map(|branch| (*branch, branch_weight(*branch, &children_of, nodes)))
        .collect();
    weighted.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });

    let mut right = Vec::<usize>::new();
    let mut left = Vec::<usize>::new();
    let mut right_weight = 0.0;
    let mut left_weight = 0.0;
    for (branch, weight) in weighted {
        if right_weight <= left_weight {
            right.push(branch);
            right_weight += weight;
        } else {
            left.push(branch);
            left_weight += weight;
        }
    }
    right.sort_unstable();
    left.sort_unstable();

    let mut columns = vec![None::<i32>; len];
    let mut centers = vec![None::<f64>; len];
    // Mirrors autoLayout.ts: the centre card's band plus a gap through the middle of each side.
    let center_gap = theme.map_or(0.0, |theme_index| {
        height_pct_of(&nodes[theme_index]) + GAP_PCT
    });
    pack_side(
        &right,
        1,
        center_gap,
        &children_of,
        nodes,
        &mut columns,
        &mut centers,
    );
    pack_side(
        &left,
        -1,
        center_gap,
        &children_of,
        nodes,
        &mut columns,
        &mut centers,
    );

    if let Some(theme_index) = theme {
        columns[theme_index] = Some(0);
        centers[theme_index] = Some(50.0);
    }

    let mut fallback_cursor = 0.0;
    for index in 0..len {
        if columns[index].is_some() || Some(index) == theme {
            continue;
        }
        let height = height_pct_of(&nodes[index]);
        columns[index] = Some(1);
        centers[index] = Some(50.0 + fallback_cursor + height / 2.0);
        fallback_cursor += height + GAP_PCT;
    }

    (0..len)
        .map(|index| {
            let column = columns[index].unwrap_or(0);
            let center = centers[index].unwrap_or(50.0);
            point_to_position(
                50.0 + column as f64 * COL_STEP,
                center - height_pct_of(&nodes[index]) / 2.0,
            )
        })
        .collect()
}

const UNKNOWN_DEPTH: i32 = i32::MIN;

fn compute_depths(nodes: &[NodeRecord]) -> Vec<i32> {
    let mut depths = vec![UNKNOWN_DEPTH; nodes.len()];
    let mut seen_at = vec![0usize; nodes.len()];

    for index in 0..nodes.len() {
        depth_of(index, index + 1, nodes, &mut depths, &mut seen_at);
    }

    depths
        .into_iter()
        .map(|depth| if depth == UNKNOWN_DEPTH { 0 } else { depth })
        .collect()
}

fn depth_of(
    index: usize,
    stamp: usize,
    nodes: &[NodeRecord],
    depths: &mut [i32],
    seen_at: &mut [usize],
) -> i32 {
    let cached = depths[index];
    if cached != UNKNOWN_DEPTH {
        return cached;
    }

    let parent_index = nodes[index].parent_index;
    if parent_index < 0 || parent_index as usize >= nodes.len() || seen_at[index] == stamp {
        depths[index] = 0;
        return 0;
    }

    seen_at[index] = stamp;
    let depth = depth_of(parent_index as usize, stamp, nodes, depths, seen_at) + 1;
    depths[index] = depth;
    depth
}

fn branch_weight(index: usize, children_of: &[Vec<usize>], nodes: &[NodeRecord]) -> f64 {
    let children = &children_of[index];
    if children.is_empty() {
        return height_pct_of(&nodes[index]);
    }
    children
        .iter()
        .map(|child| branch_weight(*child, children_of, nodes))
        .sum()
}

fn pack_side(
    group: &[usize],
    sign: i32,
    center_gap: f64,
    children_of: &[Vec<usize>],
    nodes: &[NodeRecord],
    columns: &mut [Option<i32>],
    centers: &mut [Option<f64>],
) {
    let mut cursor = 0.0;
    let mut members = Vec::<usize>::new();
    let center_gap_index = if group.len() > 1 {
        Some(group.len() / 2)
    } else {
        None
    };
    let mut gap_mid = None;
    for (position, branch) in group.iter().enumerate() {
        let previous_bottom = cursor - GAP_PCT;
        // Mirrors autoLayout.ts: the branch gap only sits next to a branch that has children.
        if position > 0
            && (!children_of[group[position - 1]].is_empty() || !children_of[*branch].is_empty())
        {
            cursor += BRANCH_GAP_PCT;
        }
        if Some(position) == center_gap_index {
            cursor += center_gap;
            gap_mid = Some((previous_bottom + cursor) / 2.0);
        }
        assign(
            *branch,
            1,
            sign,
            &mut cursor,
            &mut members,
            children_of,
            nodes,
            columns,
            centers,
        );
    }

    if members.is_empty() {
        return;
    }

    let mut top = f64::INFINITY;
    let mut bottom = f64::NEG_INFINITY;
    for id in &members {
        let center = centers[*id].unwrap_or(0.0);
        let half = height_pct_of(&nodes[*id]) / 2.0;
        top = top.min(center - half);
        bottom = bottom.max(center + half);
    }
    let mid = gap_mid.unwrap_or((top + bottom) / 2.0);
    for id in members {
        centers[id] = Some(centers[id].unwrap_or(0.0) - mid + 50.0);
    }
}

#[allow(clippy::too_many_arguments)]
fn assign(
    index: usize,
    depth: i32,
    sign: i32,
    cursor: &mut f64,
    members: &mut Vec<usize>,
    children_of: &[Vec<usize>],
    nodes: &[NodeRecord],
    columns: &mut [Option<i32>],
    centers: &mut [Option<f64>],
) -> f64 {
    columns[index] = Some(sign * depth);
    members.push(index);
    let height = height_pct_of(&nodes[index]);
    let children = &children_of[index];
    if children.is_empty() {
        let center = *cursor + height / 2.0;
        *cursor += height + GAP_PCT;
        centers[index] = Some(center);
        return center;
    }

    let mut first_child_center = None;
    let mut last_child_center = 0.0;
    for child in children {
        let child_center = assign(
            *child,
            depth + 1,
            sign,
            cursor,
            members,
            children_of,
            nodes,
            columns,
            centers,
        );
        if first_child_center.is_none() {
            first_child_center = Some(child_center);
        }
        last_child_center = child_center;
    }
    let center = (first_child_center.unwrap_or(last_child_center) + last_child_center) / 2.0;
    centers[index] = Some(center);
    center
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(parent_index: i32, is_theme_candidate: bool, subitem_count: i32) -> NodeRecord {
        NodeRecord {
            parent_index,
            is_theme_candidate,
            subitem_count,
            markdown_line_count: 0,
        }
    }

    fn markdown_node(
        parent_index: i32,
        is_theme_candidate: bool,
        markdown_line_count: i32,
    ) -> NodeRecord {
        NodeRecord {
            parent_index,
            is_theme_candidate,
            subitem_count: 0,
            markdown_line_count,
        }
    }

    #[test]
    fn centers_single_node_visually() {
        let positions = compute_positions(&[node(-1, true, 0)]);
        assert_eq!(positions, vec![(50, 46)]);
    }

    #[test]
    fn splits_two_root_children_across_both_sides() {
        let positions =
            compute_positions(&[node(-1, true, 0), node(0, false, 0), node(0, false, 0)]);
        assert_eq!(positions[0].0, 50);
        assert!(positions[1].0 > 50 || positions[2].0 > 50);
        assert!(positions[1].0 < 50 || positions[2].0 < 50);
    }

    #[test]
    fn child_extends_farther_from_center_than_parent() {
        let positions = compute_positions(&[
            node(-1, true, 0),
            node(0, false, 0),
            node(1, false, 0),
            node(2, false, 0),
        ]);
        let offset = |index: usize| (positions[index].0 - 50).abs();
        assert!(offset(2) > offset(1));
        assert!(offset(3) > offset(2));
    }

    #[test]
    fn subitems_increase_vertical_spacing() {
        let plain = compute_positions(&[
            node(-1, true, 0),
            node(0, false, 0),
            node(1, false, 0),
            node(1, false, 0),
        ]);
        let tall = compute_positions(&[
            node(-1, true, 0),
            node(0, false, 0),
            node(1, false, 4),
            node(1, false, 4),
        ]);
        assert!((tall[2].1 - tall[3].1).abs() > (plain[2].1 - plain[3].1).abs());
    }

    #[test]
    fn markdown_content_increases_vertical_spacing() {
        assert!(height_pct_of(&markdown_node(-1, true, 8)) > height_pct_of(&node(-1, true, 0)));
    }

    #[test]
    fn computes_depths_from_parent_indexes_with_missing_parents_and_cycles() {
        let records = [
            node(1, false, 0),
            node(0, false, 0),
            node(99, false, 0),
            node(-1, true, 0),
            node(0, false, 0),
        ];

        assert_eq!(compute_depths(&records), vec![2, 1, 0, 0, 3]);
    }

    #[test]
    fn js_round_matches_javascript_half_behavior() {
        assert_eq!(js_round(2.5), 3);
        assert_eq!(js_round(-3.5), -3);
        assert_eq!(js_round(-3.6), -4);
    }
}
