export const LANGUAGES = [
  { value: "python", label: "Python", ext: [".py"] },
  { value: "javascript", label: "JavaScript", ext: [".js", ".jsx", ".mjs"] },
  { value: "typescript", label: "TypeScript", ext: [".ts", ".tsx"] },
  { value: "java", label: "Java", ext: [".java"] },
  { value: "cpp", label: "C++", ext: [".cpp", ".cc", ".cxx", ".hpp", ".h"] },
  { value: "c", label: "C", ext: [".c"] },
  { value: "html", label: "HTML", ext: [".html", ".htm"] },
  { value: "css", label: "CSS", ext: [".css"] },
  { value: "sql", label: "SQL", ext: [".sql"] },
];

export const languageLabel = (value) => LANGUAGES.find((l) => l.value === value)?.label || value;

export function detectLanguage(filename) {
  const lower = filename.toLowerCase();
  return LANGUAGES.find((l) => l.ext.some((e) => lower.endsWith(e)))?.value || null;
}

export const SAMPLES = {
  python: `def two_sum(nums, target):
    for i in range(len(nums)):
        for j in range(i + 1, len(nums)):
            if nums[i] + nums[j] == target:
                return [i, j]
    return []


print(two_sum([2, 7, 11, 15], 9))
`,
  javascript: `function twoSum(nums, target) {
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      if (nums[i] + nums[j] == target) return [i, j];
    }
  }
  return [];
}

console.log(twoSum([2, 7, 11, 15], 9));
`,
  typescript: `function twoSum(nums: number[], target: number): number[] {
  for (let i = 0; i < nums.length; i++) {
    for (let j = i + 1; j < nums.length; j++) {
      if (nums[i] + nums[j] === target) return [i, j];
    }
  }
  return [];
}
`,
  java: `import java.util.Arrays;

public class Solution {
    public static int[] twoSum(int[] nums, int target) {
        for (int i = 0; i < nums.length; i++) {
            for (int j = i + 1; j < nums.length; j++) {
                if (nums[i] + nums[j] == target) return new int[]{i, j};
            }
        }
        return new int[]{};
    }

    public static void main(String[] args) {
        System.out.println(Arrays.toString(twoSum(new int[]{2, 7, 11, 15}, 9)));
    }
}
`,
  cpp: `#include <iostream>
#include <vector>

std::vector<int> twoSum(std::vector<int>& nums, int target) {
    for (int i = 0; i < nums.size(); i++) {
        for (int j = i + 1; j < nums.size(); j++) {
            if (nums[i] + nums[j] == target) return {i, j};
        }
    }
    return {};
}

int main() {
    std::vector<int> nums = {2, 7, 11, 15};
    std::vector<int> r = twoSum(nums, 9);
    if (!r.empty()) std::cout << r[0] << ", " << r[1] << std::endl;
    return 0;
}
`,
  c: `#include <stdio.h>

int main(void) {
    int nums[] = {2, 7, 11, 15};
    int n = 4, target = 9;
    for (int i = 0; i < n; i++) {
        for (int j = i + 1; j < n; j++) {
            if (nums[i] + nums[j] == target) printf("%d, %d\\n", i, j);
        }
    }
    return 0;
}
`,
  html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Hello</title>
</head>
<body>
  <h1>Hello</h1>
</body>
</html>
`,
  css: `.container {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
}
`,
  sql: `SELECT u.id, u.name, COUNT(p.id) AS projects
FROM users u
LEFT JOIN projects p ON p.user_id = u.id
GROUP BY u.id
ORDER BY projects DESC;
`,
};

export const isSample = (code) => Object.values(SAMPLES).some((s) => s.trim() === (code || "").trim());
