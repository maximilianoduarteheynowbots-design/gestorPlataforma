
import React, { useState, useEffect, useRef } from 'react';
import { type WorkItem } from '../types';
import { getWorkItemHierarchy, type HierarchyLink } from '../services/azureDevopsService';

interface FeatureTreeViewProps {
    features: WorkItem[];
    pat: string;
    orgName: string;
    projectName: string;
    onNavigateToItem: (item: WorkItem) => void;
}

// Tipos para el motor de layout
interface TreeNode {
    id: number;
    item: WorkItem;
    children: TreeNode[];
    x: number;
    y: number;
    width: number;
    height: number;
    collapsed: boolean;
}

const NODE_WIDTH = 280;
const NODE_HEIGHT = 100;
const HORIZONTAL_SPACING = 100; // Espacio entre niveles
const VERTICAL_SPACING = 40;    // Espacio entre nodos hermanos

export const FeatureTreeView: React.FC<FeatureTreeViewProps> = ({ features, pat, orgName, projectName, onNavigateToItem }) => {
    const [selectedFeatureId, setSelectedFeatureId] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const [itemsMap, setItemsMap] = useState<Map<number, WorkItem>>(new Map());
    const [links, setLinks] = useState<HierarchyLink[]>([]);
    const [rootNode, setRootNode] = useState<TreeNode | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Estado para Pan & Zoom
    const [scale, setScale] = useState(0.8);
    const [translate, setTranslate] = useState({ x: 50, y: 50 });
    const [isDragging, setIsDragging] = useState(false);
    const [lastMousePos, setLastMousePos] = useState({ x: 0, y: 0 });
    const containerRef = useRef<HTMLDivElement>(null);

    // Cargar datos al seleccionar una feature
    useEffect(() => {
        if (!selectedFeatureId) return;

        const loadData = async () => {
            setLoading(true);
            setError(null);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                const { items, links } = await getWorkItemHierarchy(pat, orgUrl, projectName, selectedFeatureId);
                
                const map = new Map<number, WorkItem>();
                items.forEach(i => map.set(i.id, i));
                setItemsMap(map);
                setLinks(links);
            } catch (err) {
                setError(err instanceof Error ? err.message : "Error cargando la jerarquía");
            } finally {
                setLoading(false);
            }
        };
        loadData();
    }, [selectedFeatureId, pat, orgName, projectName]);

    // Construir y calcular el Layout del Árbol
    useEffect(() => {
        if (!selectedFeatureId || itemsMap.size === 0) {
            setRootNode(null);
            return;
        }

        const buildTree = (parentId: number): TreeNode | null => {
            const item = itemsMap.get(parentId);
            if (!item) return null;

            // Encontrar hijos basados en links
            const childLinks = links.filter(l => l.sourceId === parentId);
            const children = childLinks
                .map(l => buildTree(l.targetId))
                .filter((n): n is TreeNode => n !== null);

            return {
                id: parentId,
                item,
                children,
                x: 0, 
                y: 0,
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
                collapsed: false // Por defecto expandido
            };
        };

        const root = buildTree(selectedFeatureId);
        
        if (root) {
            // Algoritmo simple de layout (Reingold-Tilford simplificado para izquierda-derecha)
            // 1. Calcular Y (post-order traversal)
            // 2. Calcular X (pre-order traversal basado en profundidad)
            
            let currentY = 0;

            // Nota: Este algoritmo simplificado apila verticalmente nodos sin hijos compartidos para simplicidad
            const layoutNode = (node: TreeNode, depth: number) => {
                node.x = depth * (NODE_WIDTH + HORIZONTAL_SPACING);

                if (node.children.length === 0) {
                    node.y = currentY;
                    currentY += NODE_HEIGHT + VERTICAL_SPACING;
                } else {
                    node.children.forEach(child => layoutNode(child, depth + 1));
                    // Centrar padre respecto a hijos
                    const firstChild = node.children[0];
                    const lastChild = node.children[node.children.length - 1];
                    node.y = (firstChild.y + lastChild.y) / 2;
                }
            };

            layoutNode(root, 0);
            setRootNode(root);
            
            // Auto-centrar vista inicial
            setTranslate({ x: 100, y: 100 }); 
            setScale(0.8); 
        }

    }, [itemsMap, links, selectedFeatureId]);


    // Manejadores de interacción
    const handleWheel = (e: React.WheelEvent) => {
        if (e.ctrlKey || e.metaKey) {
            // Zoom
            e.preventDefault();
            const zoomSensitivity = 0.001;
            const delta = -e.deltaY * zoomSensitivity;
            const newScale = Math.min(Math.max(0.1, scale + delta), 3);
            setScale(newScale);
        } else {
            // Pan horizontal/vertical con scroll normal si no se usa Ctrl
             setTranslate(prev => ({
                x: prev.x - e.deltaX,
                y: prev.y - e.deltaY
            }));
        }
    };

    const handleMouseDown = (e: React.MouseEvent) => {
        // Solo iniciar drag si es el fondo (no un nodo)
        if ((e.target as HTMLElement).closest('.tree-node')) return;
        setIsDragging(true);
        setLastMousePos({ x: e.clientX, y: e.clientY });
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging) return;
        const dx = e.clientX - lastMousePos.x;
        const dy = e.clientY - lastMousePos.y;
        setTranslate(prev => ({ x: prev.x + dx, y: prev.y + dy }));
        setLastMousePos({ x: e.clientX, y: e.clientY });
    };

    const handleMouseUp = () => {
        setIsDragging(false);
    };

    // --- Renderizado ---

    const getTypeColor = (type: string) => {
        switch (type.toLowerCase()) {
            case 'feature': return 'border-violet-500 bg-violet-50 dark:bg-violet-900/20';
            case 'product backlog item': return 'border-blue-500 bg-blue-50 dark:bg-blue-900/20';
            case 'task': return 'border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20';
            case 'bug': return 'border-red-500 bg-red-50 dark:bg-red-900/20';
            case 'linea': return 'border-green-500 bg-green-50 dark:bg-green-900/20';
            default: return 'border-gray-400 bg-gray-50 dark:bg-gray-800';
        }
    };

    const renderTree = (node: TreeNode) => {
        const nodes: React.ReactNode[] = [];
        const edges: React.ReactNode[] = [];

        const traverse = (n: TreeNode) => {
            // Render Nodo
            nodes.push(
                <div
                    key={n.id}
                    className={`tree-node absolute p-3 rounded-lg shadow-lg border-l-4 transition-all duration-200 cursor-pointer hover:shadow-xl group hover:-translate-y-1 ${getTypeColor(n.item.fields['System.WorkItemType'])}`}
                    style={{
                        left: n.x,
                        top: n.y,
                        width: n.width,
                        height: n.height,
                        transform: 'translate(0, 0)' // Para optimización GPU
                    }}
                    onClick={(e) => {
                         e.stopPropagation();
                         onNavigateToItem(n.item);
                    }}
                >
                    <div className="flex justify-between items-start">
                        <span className="text-[10px] font-bold uppercase tracking-wider opacity-70 text-gray-600 dark:text-gray-300 truncate max-w-[120px]">
                            {n.item.fields['System.WorkItemType']}
                        </span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/50 dark:bg-black/30 border border-gray-200 dark:border-gray-600 truncate max-w-[100px]`}>
                            {n.item.fields['System.State']}
                        </span>
                    </div>
                    <div className="mt-1 font-semibold text-sm line-clamp-2 text-gray-800 dark:text-gray-100 leading-snug" title={n.item.fields['System.Title']}>
                        <span className="font-mono text-xs opacity-60 mr-1">#{n.id}</span>
                        {n.item.fields['System.Title']}
                    </div>
                    <div className="mt-auto pt-2 flex justify-between items-center absolute bottom-3 left-3 right-3">
                        <div className="flex items-center">
                            {n.item.fields['System.AssignedTo']?.displayName ? (
                                <div className="w-6 h-6 rounded-full bg-gradient-to-br from-brand-primary to-brand-secondary text-white flex items-center justify-center text-xs font-bold shadow-sm" title={n.item.fields['System.AssignedTo'].displayName}>
                                    {n.item.fields['System.AssignedTo'].displayName.charAt(0)}
                                </div>
                            ) : (
                                <div className="w-6 h-6 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs text-gray-500">?</div>
                            )}
                            <span className="ml-2 text-xs text-gray-500 dark:text-gray-400 truncate max-w-[140px]">
                                {n.item.fields['System.AssignedTo']?.displayName?.split(' ')[0] || 'Sin asignar'}
                            </span>
                        </div>
                    </div>
                </div>
            );

            // Render Conexiones (Edges)
            n.children.forEach(child => {
                const startX = n.x + n.width;
                const startY = n.y + n.height / 2;
                const endX = child.x;
                const endY = child.y + child.height / 2;

                // Curva Bezier Cubic
                const c1x = startX + (endX - startX) / 2;
                const c1y = startY;
                const c2x = startX + (endX - startX) / 2;
                const c2y = endY;

                const pathData = `M ${startX} ${startY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endX} ${endY}`;

                edges.push(
                    <path
                        key={`${n.id}-${child.id}`}
                        d={pathData}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        className="text-gray-300 dark:text-gray-600 transition-colors duration-300"
                    />
                );

                traverse(child);
            });
        };

        traverse(node);
        return { nodes, edges };
    };

    const treeElements = rootNode ? renderTree(rootNode) : { nodes: [], edges: [] };

    return (
        <div className="flex flex-col h-[calc(100vh-180px)] animate-fade-in">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-light-card dark:bg-dark-card shadow-sm rounded-lg mb-4 z-10 border border-gray-100 dark:border-gray-700">
                <div className="w-full sm:w-1/3">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Seleccionar Feature
                    </label>
                    <select
                        value={selectedFeatureId || ''}
                        onChange={(e) => setSelectedFeatureId(Number(e.target.value))}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-1 focus:ring-brand-primary"
                    >
                        <option value="" disabled>-- Elige una Feature --</option>
                        {features.map(f => (
                            <option key={f.id} value={f.id}>
                                #{f.id} - {f.fields['System.Title']}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="flex items-center gap-4">
                    <div className="hidden md:flex gap-4 text-xs text-gray-500 dark:text-gray-400">
                        <div className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-100 border border-blue-400"></span> PBI</div>
                        <div className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-yellow-100 border border-yellow-400"></span> Task</div>
                        <div className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-100 border border-red-400"></span> Bug</div>
                    </div>
                    <div className="h-8 w-px bg-gray-300 dark:bg-gray-600 hidden md:block"></div>
                    <div className="flex items-center gap-2">
                        <button 
                            onClick={() => { setScale(0.8); setTranslate({ x: 100, y: 100 }); }}
                            className="px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 rounded-md transition font-semibold"
                        >
                            Centrar Vista
                        </button>
                    </div>
                </div>
            </div>

            <div 
                ref={containerRef}
                className="flex-1 relative overflow-hidden bg-gray-50 dark:bg-[#1a1a1a] rounded-lg border border-gray-200 dark:border-gray-700 cursor-grab active:cursor-grabbing shadow-inner"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onWheel={handleWheel}
            >
                {/* Background Grid Pattern */}
                <div 
                    className="absolute inset-0 pointer-events-none opacity-10 dark:opacity-20"
                    style={{
                        backgroundImage: `radial-gradient(circle, #888 1px, transparent 1px)`,
                        backgroundSize: `${25 * scale}px ${25 * scale}px`,
                        backgroundPosition: `${translate.x}px ${translate.y}px`
                    }}
                />

                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center z-50 bg-white/60 dark:bg-black/60 backdrop-blur-sm transition-opacity">
                        <div className="flex flex-col items-center p-6 bg-light-card dark:bg-dark-card rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700">
                            <svg className="animate-spin h-10 w-10 text-brand-primary mb-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            <span className="font-semibold text-gray-800 dark:text-gray-200">Explorando Nodos...</span>
                        </div>
                    </div>
                )}

                {!loading && !rootNode && !error && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 pointer-events-none">
                        <svg className="w-16 h-16 mb-4 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>
                        <p className="text-lg font-medium">Selecciona una Feature para visualizar su flujo</p>
                    </div>
                )}

                {!loading && error && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-red-500 pointer-events-none p-4 text-center">
                        <svg className="w-12 h-12 mb-2 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        <p className="font-bold">{error}</p>
                    </div>
                )}

                {/* Canvas Content */}
                <div 
                    style={{
                        transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
                        transformOrigin: '0 0',
                        width: '100%',
                        height: '100%',
                        position: 'absolute',
                        willChange: 'transform'
                    }}
                >
                    <svg className="absolute overflow-visible pointer-events-none" style={{ width: '1px', height: '1px', zIndex: 0 }}>
                        {treeElements.edges}
                    </svg>
                    <div className="absolute top-0 left-0 w-full h-full z-10">
                        {treeElements.nodes}
                    </div>
                </div>
            </div>
        </div>
    );
};
