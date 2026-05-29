import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import "./App.css";
import { Tree, Input, Spin, Empty, Dropdown, MenuProps } from "antd";
import { 
  CloseOutlined, 
  SearchOutlined, 
  CaretRightOutlined, 
  MoreOutlined,
  DeleteOutlined,
  MinusOutlined,
  ExportOutlined,
  GithubOutlined
} from "@ant-design/icons";
import faviconNewtabIcon from './favicon_newtab.png';

interface TabObj {
  id: number;
  windowId: number;
  openerTabId?: number;
  children: TabObj[];
  title?: string;
  favIconUrl?: string;
  active?: boolean;
  url?: string;
  pinned?: boolean;
}

function buildTabObj(chromeTab: chrome.tabs.Tab): TabObj {
  return {
    id: chromeTab.id!,
    windowId: chromeTab.windowId,
    openerTabId: chromeTab.openerTabId,
    children: [],
    title: chromeTab.title,
    favIconUrl: chromeTab.favIconUrl,
    active: chromeTab.active,
    url: chromeTab.url,
    pinned: chromeTab.pinned ?? false
  };
}

const getDomain = (url?: string) => {
  if (!url) return '';
  try {
    const u = new URL(url);
    return u.hostname;
  } catch (e) {
    return url;
  }
};

const filterTreeData = (nodes: TabObj[], searchValue: string): TabObj[] => {
  if (!searchValue) return nodes;
  return nodes.map(node => {
    const children = filterTreeData(node.children, searchValue);
    const match = (node.title?.toLowerCase().includes(searchValue.toLowerCase()) || 
                   node.url?.toLowerCase().includes(searchValue.toLowerCase()));
    if (match || children.length > 0) {
      return { ...node, children };
    }
    return null;
  }).filter((n): n is TabObj => n !== null);
};

const App: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [roots, setRoots] = useState<TabObj[]>([]);
  const [tabMap, setTabMap] = useState<Record<number, TabObj>>({});
  const [activeKeys, setActiveKeys] = useState<number[]>([]);
  const [searchValue, setSearchValue] = useState('');
  const [pinnedTabs, setPinnedTabs] = useState<TabObj[]>([]);
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [autoExpandParent, setAutoExpandParent] = useState(true);


  const initTree = useCallback(() => {
    setLoading(true);
    chrome.tabs.query({}, (tabs) => {
      chrome.storage.local.get(['openerTabIdMap'], (result) => {
        const openerTabIdMap = result.openerTabIdMap || {};
        const newTabMap: Record<number, TabObj> = {};
        const newRoots: TabObj[] = [];
        const newActiveKeys: number[] = [];
        const newPinnedTabs: TabObj[] = [];

        // 1. Create all TabObjs
        tabs.forEach((tab) => {
          if (!tab.id) return;
          const tabObj = buildTabObj(tab);
          // Use stored openerTabId if available
          if (openerTabIdMap[tab.id]) {
            tabObj.openerTabId = openerTabIdMap[tab.id];
          }
          newTabMap[tabObj.id] = tabObj;
          if (tab.active) {
            newActiveKeys.push(tab.id);
          }
        });

        // 2. Determine which pinned tabs have children (by openerTabId)
        const pinnedWithChildren = new Set<number>();
        Object.values(newTabMap).forEach((tabObj) => {
          if (tabObj.openerTabId && newTabMap[tabObj.openerTabId]?.pinned) {
            pinnedWithChildren.add(tabObj.openerTabId);
          }
        });

        // 3. Separate pinned tabs without children to the top bar
        const pinnedBarIds = new Set<number>();
        Object.values(newTabMap).forEach((tabObj) => {
          if (tabObj.pinned && !pinnedWithChildren.has(tabObj.id)) {
            pinnedBarIds.add(tabObj.id);
            newPinnedTabs.push(tabObj);
          }
        });
        newPinnedTabs.sort((a, b) => a.id - b.id);

        // 4. Link the tree (skip pinned-bar tabs)
        Object.values(newTabMap).forEach((tabObj) => {
          if (pinnedBarIds.has(tabObj.id)) return;
          if (tabObj.openerTabId && newTabMap[tabObj.openerTabId] && !pinnedBarIds.has(tabObj.openerTabId)) {
            newTabMap[tabObj.openerTabId].children.push(tabObj);
          } else {
            newRoots.push(tabObj);
          }
        });

        setPinnedTabs(newPinnedTabs);
        setRoots(newRoots);
        setTabMap(newTabMap);
        setActiveKeys(newActiveKeys);
        setExpandedKeys(Object.keys(newTabMap).map(Number)); // Expand all by default
        setLoading(false);
      });
    });
  }, []);

  useEffect(() => {
    initTree();
  }, [initTree]);

  // ── Drag-to-close multi-select ──
  const treeContainerRef = useRef<HTMLDivElement>(null);
  const flatNodes = useRef<TabObj[]>([]);
  const [dragRange, setDragRange] = useState<{a:number;b:number}|null>(null);

  const treeData = useMemo(() => filterTreeData(roots, searchValue), [roots, searchValue]);

  // Flatten treeData in DFS order → matches Tree visual order
  const flatTree = useMemo(() => {
    const walk = (ns: TabObj[], out: TabObj[] = []) => {
      ns.forEach(n => { out.push(n); walk(n.children, out); });
      return out;
    };
    return walk(treeData);
  }, [treeData]);

  useEffect(() => {
    flatNodes.current = flatTree;
  }, [flatTree]);

  // Window-level mousemove/mouseup for drag range tracking
  useEffect(() => {
    if (!dragRange) return;
    const onMove = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-tab-id]');
      if (el) {
        const id = parseInt(el.getAttribute('data-tab-id')!);
        const idx = flatNodes.current.findIndex(n => n.id === id);
        if (idx !== -1) setDragRange(prev => prev ? { a: prev.a, b: idx } : null);
      }
    };
    const onUp = () => setDragRange(prev => {
      if (!prev) return null;
      if (prev.a === prev.b) closeTabTree(flatNodes.current[prev.a]); // click, no drag
      else {
        const min = Math.min(prev.a, prev.b), max = Math.max(prev.a, prev.b);
        chrome.tabs.remove(flatNodes.current.slice(min, max + 1).map(n => n.id), () => initTree());
      }
      return null;
    });
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [dragRange, initTree]);

  // Keep total popup height consistent with original (~564px)
  const treeHeight = pinnedTabs.length > 0 && !loading ? 455 : 500;

  const onSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { value } = e.target;
    setSearchValue(value);
    setAutoExpandParent(true);
    if (value) {
       // Expand all nodes when searching
       setExpandedKeys(Object.keys(tabMap).map(Number));
    } else {
       // When search is cleared, keep all expanded (default view)
       setExpandedKeys(Object.keys(tabMap).map(Number));
    }
  };

  const onExpand = (newExpandedKeys: React.Key[]) => {
    setExpandedKeys(newExpandedKeys);
    setAutoExpandParent(false);
  };

  const getAllIds = (node: TabObj): number[] => {
    let visited: number[] = [], queue: TabObj[] = [];
    queue.push(node);
    while (queue.length) {
      const current = queue.shift()!;
      visited.push(current.id);
      if (current.children) queue.push(...current.children);
    }
    return visited;
  };

  const closeTabOnly = (node: TabObj) => {
    chrome.tabs.remove(node.id, () => initTree());
  };

  const closeTabTree = (node: TabObj) => {
    const ids = getAllIds(node);
    chrome.tabs.remove(ids, () => initTree());
  };

  const closeChildrenOnly = (node: TabObj) => {
    const ids = getAllIds(node).filter(id => id !== node.id);
    if (ids.length > 0) {
      chrome.tabs.remove(ids, () => initTree());
    }
  };

  const moveTreeToNewWindow = (node: TabObj) => {
    const allIds = getAllIds(node);
    if (allIds.length === 0) return;
    
    chrome.windows.create({ tabId: node.id, focused: true }, (newWindow) => {
      if (!newWindow || !newWindow.id) return;
      const childrenIds = allIds.filter(id => id !== node.id);
      if (childrenIds.length > 0) {
        chrome.tabs.move(childrenIds, { windowId: newWindow.id, index: -1 }, () => {
          initTree();
        });
      } else {
        initTree();
      }
    });
  };

  const renderTabTitle = (nodeData: any) => {
    const node = nodeData as TabObj;

    // Check if node is in drag-close range for highlighting
    const flat = flatNodes.current;
    const nodeIdx = flat.findIndex(n => n.id === node.id);
    const inDragRange = dragRange && nodeIdx !== -1 &&
      nodeIdx >= Math.min(dragRange.a, dragRange.b) &&
      nodeIdx <= Math.max(dragRange.a, dragRange.b);

    const domain = getDomain(node.url);
    
    const menuItems: MenuProps['items'] = [
      {
        key: 'close-tree',
        label: chrome.i18n.getMessage('closeTree'),
        icon: <CloseOutlined />,
        danger: true,
        onClick: (e) => { e.domEvent.stopPropagation(); closeTabTree(node); }
      },
      {
        key: 'close-current',
        label: chrome.i18n.getMessage('closeCurrent'),
        icon: <MinusOutlined />,
        onClick: (e) => { e.domEvent.stopPropagation(); closeTabOnly(node); }
      },
      {
        key: 'close-children',
        label: chrome.i18n.getMessage('closeChildren'),
        icon: <DeleteOutlined />,
        disabled: !node.children || node.children.length === 0,
        onClick: (e) => { e.domEvent.stopPropagation(); closeChildrenOnly(node); }
      },
      {
        type: 'divider',
      },
      {
        key: 'move-window',
        label: chrome.i18n.getMessage('moveToNewWindow'),
        icon: <ExportOutlined />,
        onClick: (e) => { e.domEvent.stopPropagation(); moveTreeToNewWindow(node); }
      }
    ];

    return (
      <div className={`chrome-tab-item${inDragRange ? ' in-close-range' : ''}`} data-tab-id={node.id}>
        <div className="chrome-tab-content" onClick={() => { chrome.tabs.update(node.id, { active: true }) }}>
          <div className="chrome-tab-favicon-wrapper">
             <img
               className="chrome-tab-favicon"
               src={node.favIconUrl || faviconNewtabIcon}
               alt=""
               onError={(e) => { (e.target as HTMLImageElement).src = faviconNewtabIcon; }}
             />
          </div>
          <div className="chrome-tab-info">
             <div className="chrome-tab-title" title={node.title}>{node.title}</div>
             <div className="chrome-tab-domain">{domain}</div>
          </div>
        </div>
        <div className="action-btn" onClick={(e) => e.stopPropagation()}>
           <div 
             className="icon-btn close-tree-btn" 
             title={chrome.i18n.getMessage('closeTree')}
             onMouseDown={(e) => {
               e.stopPropagation();
               e.preventDefault();
               const idx = flatNodes.current.findIndex(n => n.id === node.id);
               if (idx !== -1) setDragRange({ a: idx, b: idx });
             }}
           >
             <CloseOutlined />
           </div>
           <Dropdown menu={{ items: menuItems }} trigger={['click']} placement="bottomRight" arrow>
              <div className="icon-btn more-btn">
                 <MoreOutlined />
              </div>
           </Dropdown>
        </div>
      </div>
    );
  };



  return (
    <div className="App">
      <div className="search-bar-container">
         <Input 
            placeholder={chrome.i18n.getMessage('searchPlaceholder')}
            prefix={<SearchOutlined style={{ color: 'rgba(0,0,0,.25)' }} />} 
            onChange={onSearch}
            bordered={false}
            className="chrome-search-input"
            style={{ flex: 1 }}
         />
         <a 
            href="https://github.com/gaoliang/tab-tree" 
            target="_blank" 
            rel="noopener noreferrer"
            className="github-link"
            title={chrome.i18n.getMessage('sourceCode')}
         >
            <GithubOutlined style={{ fontSize: '20px', color: '#5f6368' }} />
         </a>
      </div>
      {/* Pinned Tabs Bar — compact favicon icons */}
      {pinnedTabs.length > 0 && !loading && (
        <div className="pinned-tabs-bar">
          {pinnedTabs.map(tab => (
            <div
              key={tab.id}
              className={`pinned-tab-item ${tab.active ? 'pinned-tab-active' : ''}`}
              onClick={() => chrome.tabs.update(tab.id, { active: true })}
              title={tab.title}
            >
              <img
                className="pinned-tab-favicon"
                src={tab.favIconUrl || faviconNewtabIcon}
                alt=""
                onError={(e) => { (e.target as HTMLImageElement).src = faviconNewtabIcon; }}
              />
            </div>
          ))}
        </div>
      )}
      <div className="tree-container" ref={treeContainerRef}>  
        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px' }}>
            <Spin />
          </div>
        ) : treeData.length > 0 ? (
          <Tree
            fieldNames={{ title: "title", key: "id", children: "children" }}
            showLine={false}
            switcherIcon={<CaretRightOutlined />}
            blockNode
            onExpand={onExpand}
            expandedKeys={expandedKeys}
            autoExpandParent={autoExpandParent}
            defaultExpandAll
            treeData={treeData}
            selectedKeys={activeKeys}
            titleRender={renderTabTitle}
            height={treeHeight}
            itemHeight={40} // Reduced height
          />
        ) : (
          <Empty description={chrome.i18n.getMessage('emptyState')} image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ marginTop: 40 }} />
        )}
      </div>
    </div>
  );
};

export default App;
